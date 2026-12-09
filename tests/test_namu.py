import io
import unittest
from email.message import Message
from urllib.error import HTTPError, URLError
from unittest.mock import patch

from scripts.namu import Article, fetch as fetch_article, lookup


class Response(io.BytesIO):
    def __init__(self, html, url="https://namu.wiki/w/%EC%84%9C%EC%9A%B8"):
        super().__init__(html.encode())
        self.url = url
        self.headers = Message()
        self.headers["Content-Type"] = "text/html; charset=utf-8"

    def geturl(self):
        return self.url


class NamuTests(unittest.TestCase):
    @patch("scripts.namu.urlopen")
    def test_article(self, fetch):
        fetch.return_value = Response("""
            <nav>검색</nav><article><h1>문서 정보</h1>
            <div class="wiki-content"><h2>개요</h2>
            <p>서울은 <b>도시</b>다. <a href="/w/Korea">한국</a></p>
            <a href="/image"><picture><img src="photo" alt="사진"></picture></a>
            <ul><li>첫째</li><li>둘째</li></ul>
            <table><tr><th>구</th></tr><tr><td>중구</td></tr></table>
            </div></article><footer>광고</footer>""")
        output = lookup("서울")
        self.assertEqual(fetch.call_count, 1)
        self.assertEqual(fetch.call_args.args[0].full_url, "https://namu.wiki/w/%EC%84%9C%EC%9A%B8")
        self.assertIn("# 서울\n\n## 개요", output)
        self.assertIn("서울은 **도시**다. [한국](<https://namu.wiki/w/Korea>)", output)
        self.assertIn("- 첫째\n- 둘째", output)
        self.assertIn("| 구 |\n| --- |\n| 중구 |", output)
        self.assertIn("[나무위키 원문](<https://namu.wiki/w/%EC%84%9C%EC%9A%B8>)", output)
        for unwanted in ("사진", "/image", "photo", "문서 정보", "광고", "검색"):
            self.assertNotIn(unwanted, output)

    @patch("scripts.namu.urlopen")
    def test_redirect_uses_destination_document_title_and_link(self, fetch):
        final_url = "https://namu.wiki/w/%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C?from=%EC%84%9C%EC%9A%B8"
        fetch.return_value = Response("<article><p>서울특별시 본문</p></article>", final_url)
        self.assertEqual(lookup("서울"), f"# 서울특별시\n\n서울특별시 본문\n\n[나무위키 원문](<{final_url}>)")

    @patch("scripts.namu.urlopen")
    def test_search_results_are_not_displayed_as_article(self, fetch):
        fetch.return_value = Response("<article>추천 결과</article>", "https://namu.wiki/Search?q=C%2B%2B%3F")
        self.assertIn("찾을 수 없습니다", lookup("C++?"))
        self.assertEqual(fetch.call_args.args[0].full_url, "https://namu.wiki/w/C%2B%2B%3F")

    @patch("scripts.namu.urlopen")
    def test_missing_and_restricted(self, fetch):
        for code, message in [(404, "찾을 수 없습니다"), (403, "접속을 제한"),
                              (429, "접속을 제한"), (503, "503")]:
            with self.subTest(code=code):
                fetch.side_effect = HTTPError("", code, "", {}, None)
                self.assertIn(message, lookup("제목"))
        fetch.side_effect = URLError("offline")
        self.assertIn("연결할 수 없습니다", lookup("제목"))

    @patch("scripts.namu.urlopen")
    def test_soft_missing_and_unknown_page(self, fetch):
        fetch.return_value = Response("<article><p>해당 문서가 존재하지 않습니다.</p></article>")
        self.assertIn("찾을 수 없습니다", lookup("제목"))
        fetch.return_value = Response("<title>Attention Required!</title>")
        self.assertIn("본문을 읽을 수 없습니다", lookup("제목"))

    @patch("scripts.namu.urlopen")
    def test_empty_input(self, fetch):
        self.assertIn("사용법", lookup(" "))
        fetch.assert_not_called()

    @patch("scripts.namu.urlopen")
    def test_article_fields_for_the_pane(self, fetch):
        fetch.return_value = Response("<article><h1>서울특별시</h1><p>본문 <a href='/w/Korea'>한국</a></p></article>")
        article = fetch_article("서울")
        self.assertIsInstance(article, Article)
        self.assertEqual(article.title, "서울특별시")
        self.assertEqual(article.url, "https://namu.wiki/w/%EC%84%9C%EC%9A%B8")
        self.assertEqual(article.body, "본문 [한국](<https://namu.wiki/w/Korea>)")

    @patch("scripts.namu.urlopen")
    def test_section_numbers_and_names_point_to_the_rendered_heading(self, fetch):
        fetch.return_value = Response("""<article><h1>제목</h1><p>😀 본문</p>
            <h3><a id="s-2.1" href="#toc">2.1.</a>
            <span id="상세 설명"><b>상세 설명</b></span></h3><p>내용</p></article>""")
        doc = fetch_article("제목")
        offset = len(doc.body.partition("### ")[0].encode("utf-16-le")) // 2
        self.assertEqual(doc.sections, [{"ids": ["s-2.1", "상세 설명"], "offset": offset}])
        self.assertNotIn("\x00", doc.markdown())
        self.assertIn("😀 본문\n\n### 2.1.", doc.markdown())
