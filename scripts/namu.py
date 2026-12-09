#!/usr/bin/env python3
"""Look up one NamuWiki title and print its article as Markdown."""
import json
import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urljoin, urlsplit
from urllib.request import Request, urlopen

SITE = "https://namu.wiki"
VOID = set("area base br col embed hr img input link meta param source track wbr".split())
SKIP = set("head nav aside footer header button script style noscript template picture svg img iframe video audio".split())
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]")


class Element:
    def __init__(self, tag, attrs=()):
        self.tag = tag
        self.attrs = dict(attrs)
        self.classes = (self.attrs.get("class") or "").split()
        self.children = []


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.root = Element("root")
        self.stack = [self.root]
        self.elements = []

    def handle_starttag(self, tag, attrs):
        node = Element(tag, attrs)
        self.stack[-1].children.append(node)
        self.elements.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def heading_ids(node):
    ids = []
    if node.attrs.get("id"):
        ids.append(node.attrs["id"])
    for child in node.children:
        if isinstance(child, Element):
            ids.extend(heading_ids(child))
    return ids


def render(node, url, depth=0, sections=None):
    if isinstance(node, str):
        return re.sub(r"\s+", " ", CONTROL.sub("", node))
    tag = node.tag
    if tag in SKIP or "hidden" in node.attrs or "wiki-edit-section" in node.classes:
        return ""
    if tag == "br":
        return "\n"
    if tag in ("pre", "code"):
        def code_text(part):
            if isinstance(part, str):
                return CONTROL.sub("", part)
            if part.tag in SKIP:
                return ""
            if part.tag == "br":
                return "\n"
            return "".join(code_text(child) for child in part.children)

        code = code_text(node)
        longest = max((len(run) for run in re.findall(r"`+", code)), default=0)
        fence = "`" * max(3 if tag == "pre" else 1, longest + 1)
        if tag == "pre":
            return "\n\n" + fence + "\n" + code.rstrip("\n") + "\n" + fence + "\n\n"
        return fence + code + fence
    if tag in ("ul", "ol"):
        lines = []
        for child in node.children:
            if isinstance(child, Element) and child.tag == "li":
                bullet = "-" if tag == "ul" else str(len(lines) + 1) + "."
                lines.append("  " * depth + bullet + " " + render(child, url, depth + 1, sections).strip())
        return "\n" + "\n".join(lines) + "\n"
    if tag == "table":
        rows = []
        def collect(parent):
            for row in parent.children:
                if not isinstance(row, Element):
                    continue
                if row.tag in ("thead", "tbody", "tfoot"):
                    collect(row)
                elif row.tag == "tr":
                    cells = [render(cell, url, sections=sections).strip() for cell in row.children
                             if isinstance(cell, Element) and cell.tag in ("td", "th")]
                    if cells:
                        rows.append([re.sub(r"\s+", " ", c).replace("|", r"\|") for c in cells])
        collect(node)
        if not rows:
            return ""
        width = max(map(len, rows))
        rows.insert(1, ["---"] * width)
        return "\n\n" + "\n".join("| " + " | ".join(row + [""] * (width - len(row))) + " |"
                                  for row in rows) + "\n\n"
    body = "".join(render(child, url, depth, sections) for child in node.children)
    label = body.strip()
    if not label:
        return body
    if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
        marker = ""
        if sections is not None and tag != "h1":
            ids = heading_ids(node)
            if ids:
                marker = f"\x00{len(sections)}\x00"
                sections.append(ids)
        return "\n\n" + marker + "#" * int(tag[1]) + " " + label + "\n\n"
    if tag in ("b", "strong"):
        return "**" + body + "**"
    if tag in ("i", "em"):
        return "*" + body + "*"
    if tag == "a" and node.attrs.get("href"):
        if label == "[편집]":
            return ""
        if re.fullmatch(r"s-\d+(?:\.\d+)*", node.attrs.get("id", "")):
            return label + " "
        target = urljoin(url, CONTROL.sub("", node.attrs["href"]))
        if urlsplit(target).scheme in ("http", "https"):
            return "[" + label + "](<" + target.replace(">", "%3E") + ">)"
    if tag in ("p", "div", "section", "blockquote"):
        return "\n\n" + label + "\n\n"
    return body


def rendered_article(page):
    # Current skin places the document between its title and license notice.
    heading = next((n for n in page.elements if n.tag == "h1"), None)
    license_link = next((n for n in reversed(page.elements)
                         if n.tag == "a" and (n.attrs.get("rel") == "license" or
                            (n.attrs.get("href") or "").startswith("//creativecommons.org/licenses/"))), None)
    if not heading or not license_link:
        return None
    parents = {child: n for n in [page.root, *page.elements]
               for child in n.children if isinstance(child, Element)}
    titles = set()
    while heading in parents:
        titles.add(heading)
        heading = parents[heading]
    branch = license_link
    while branch in parents:
        parent = parents[branch]
        if parent in titles:
            siblings = [n for n in parent.children if isinstance(n, Element)]
            index = siblings.index(branch)
            if index and siblings[index - 1] not in titles:
                return siblings[index - 1]
            break
        branch = parent
    return None


def convert(html, title, url, use_canonical=False):
    page = Page()
    page.feed(html)
    page.close()
    if use_canonical:
        canonical = next((n.attrs.get("href") for n in page.elements
                          if n.tag == "link" and n.attrs.get("rel") == "canonical"), "")
        dest = urlsplit(canonical or "")
        if dest.scheme != "https" or dest.netloc != "namu.wiki" or not dest.path.startswith("/w/"):
            return "나무위키 문서 응답을 확인할 수 없습니다.\n" + url
        url, title = canonical, unquote(dest.path[3:])
    article = next((node for node in page.elements if "wiki-content" in node.classes
                    or "wiki-article" in node.classes), None)
    explicit_content = article is not None
    if article is None:
        article = next((node for node in page.elements if node.tag == "article"), None)
    if article is None:
        article = rendered_article(page)
    if (not explicit_content
            and any(n.tag == "a" and "새 문서 만들기" in n.children for n in page.elements)
            and any(isinstance(c, str) and c.strip() == "해당 문서를 찾을 수 없습니다."
                    for n in page.elements for c in n.children)):
        return f'나무위키에서 “{title}” 문서를 찾을 수 없습니다.'
    if article is None:
        return "나무위키 문서 본문을 읽을 수 없습니다.\n" + url
    section_ids = []
    body = re.sub(r"\n[ \t]*\n(?:[ \t]*\n)+", "\n\n", render(article, url, sections=section_ids)).strip()
    missing = ("해당 문서가 존재하지 않습니다.", "이 문서가 존재하지 않습니다.")
    if not explicit_content and any(line.strip() in missing for line in body.splitlines()):
        return f'나무위키에서 “{title}” 문서를 찾을 수 없습니다.'
    if not body:
        return "표시할 텍스트가 없습니다.\n" + url
    if body.startswith("# "):
        heading, _, rest = body.partition("\n")
        title, body = heading[2:].strip() or title, rest.strip()
    # Record offsets after whitespace normalization and title removal, in the
    # UTF-16 units JavaScript uses for page boundaries.
    parts, sections = [], []
    cursor = offset = 0
    for mark in re.finditer(r"\x00(\d+)\x00", body):
        part = body[cursor:mark.start()]
        parts.append(part)
        offset += len(part.encode("utf-16-le")) // 2
        sections.append({"ids": section_ids[int(mark[1])], "offset": offset})
        cursor = mark.end()
    parts.append(body[cursor:])
    return Article(title, url, "".join(parts), sections)


class Article:
    def __init__(self, title, url, body, sections=()):
        self.title, self.url, self.body = title, url, body
        self.sections = sections

    def markdown(self):
        body = "# " + self.title + ("\n\n" + self.body if self.body else "")
        return body + "\n\n[나무위키 원문](<" + self.url + ">)"


def lookup(title, browser=None):
    result = fetch(title, browser)
    return result.markdown() if isinstance(result, Article) else result


def fetch(title, browser=None):
    """Return an Article, or the message to show in its place."""
    title = " ".join(CONTROL.sub("", title).split())
    if not title:
        return '사용법: /namu "제목"'
    url = SITE + "/w/" + quote(title, safe="/")
    if browser:
        try:
            result = subprocess.run([browser, "-no-connect", "-anonymous", "-source", url],
                                    capture_output=True, timeout=20)
        except (OSError, subprocess.TimeoutExpired):
            return "Links에서 나무위키에 연결할 수 없습니다.\n" + url
        if result.returncode or len(result.stdout) > 16 * 1024 * 1024:
            return "Links에서 문서를 읽을 수 없습니다.\n" + url
        return convert(result.stdout.decode("utf-8", errors="replace"), title, url, use_canonical=True)
    request = Request(url, headers={"User-Agent": "namu-claude-plugin/0.1", "Accept": "text/html"})
    try:
        with urlopen(request, timeout=12) as response:
            final_url = response.geturl()
            destination = urlsplit(final_url)
            if (destination.scheme != "https" or destination.netloc != "namu.wiki"
                    or response.headers.get_content_type() != "text/html"):
                return "나무위키 문서 응답을 확인할 수 없습니다.\n" + url
            if destination.path == "/Search":
                return f'나무위키에서 “{title}” 문서를 찾을 수 없습니다.'
            if not destination.path.startswith("/w/") or destination.path == "/w/":
                return "이동할 나무위키 문서를 확인할 수 없습니다.\n" + url
            document_title = unquote(destination.path[3:])
            raw = response.read(16 * 1024 * 1024 + 1)
            if len(raw) > 16 * 1024 * 1024:
                return "문서가 조회 크기 한도를 초과했습니다.\n" + url
            return convert(raw.decode("utf-8", errors="replace"), document_title, final_url)
    except HTTPError as error:
        if error.code in (404, 410):
            return f'나무위키에서 “{title}” 문서를 찾을 수 없습니다.'
        if error.code in (401, 403, 429):
            problem = f"나무위키가 접속을 제한했습니다 (HTTP {error.code})."
        else:
            problem = f"나무위키가 조회 요청에 실패했습니다 (HTTP {error.code})."
    except (OSError, URLError, HTTPException):
        problem = "나무위키에 연결할 수 없습니다."
    return problem + "\n" + url


if __name__ == "__main__":
    args = sys.argv[1:]
    as_json = args[:1] == ["--json"]
    if as_json:
        args = args[1:]
    if not " ".join(args).strip():
        sys.exit('사용법: namu.py [--json] "제목"')
    browser = shutil.which("links") or shutil.which(str(Path.home() / ".local/bin/links"))
    if as_json:
        result = fetch(" ".join(args), browser)
        payload = (vars(result) if isinstance(result, Article) else {"message": result})
        print(json.dumps(payload, ensure_ascii=False))
    else:
        print(lookup(" ".join(args), browser))
