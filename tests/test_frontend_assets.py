"""前端静态资源契约：文件齐全、样式与脚本无字面色值、首页注入会话令牌。"""
from __future__ import annotations

import re
from pathlib import Path

from conftest import TEST_TOKEN

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "src" / "static"
COLOR_LITERAL = re.compile(r"#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(")


def test_static_assets_exist():
    expected = [
        STATIC / "index.html",
        STATIC / "tokens.css",
        STATIC / "styles.css",
        STATIC / "js" / "app.js",
        STATIC / "js" / "api.js",
        STATIC / "js" / "ui.js",
    ]
    missing = [str(p.relative_to(ROOT)) for p in expected if not p.is_file()]
    assert missing == []


def test_styles_and_scripts_have_no_literal_colors():
    # 颜色单一真源在 tokens.css；组件样式与脚本不得出现字面色值。
    offenders = []
    targets = [STATIC / "styles.css", *sorted((STATIC / "js").glob("*.js"))]
    for path in targets:
        text = path.read_text(encoding="utf-8")
        for match in COLOR_LITERAL.finditer(text):
            line = text.count("\n", 0, match.start()) + 1
            offenders.append(f"{path.name}:{line}:{match.group(0)}")
    assert offenders == []


def test_tokens_define_select_arrow_and_theme_vars():
    text = (STATIC / "tokens.css").read_text(encoding="utf-8")
    for token in ("--select-arrow", "--col-left", "--col-right", "--accent", "--panel", "--ink"):
        assert token in text
    # 自定义尺寸选项等组件只消费 Token，不重复定义颜色
    styles = (STATIC / "styles.css").read_text(encoding="utf-8")
    assert "var(--select-arrow)" in styles


def test_index_served_with_injected_token_and_cookie(raw_client):
    response = raw_client.get("/")
    assert response.status_code == 200
    assert "__ST_TOKEN_VALUE__" not in response.text
    assert f'window.__ST_TOKEN__ = "{TEST_TOKEN}";' in response.text
    assert response.headers.get("cache-control") == "no-store"
    assert "st_session" in response.cookies
    assert response.cookies["st_session"] == TEST_TOKEN
    assert response.headers.get("set-cookie", "").lower().find("httponly") != -1


def test_static_files_are_served(raw_client):
    for path in ("/static/tokens.css", "/static/styles.css", "/static/js/app.js", "/static/js/api.js", "/static/js/ui.js"):
        response = raw_client.get(path)
        assert response.status_code == 200, path
        assert response.content, path


def test_favicon_returns_empty_204(raw_client):
    response = raw_client.get("/favicon.ico")
    assert response.status_code == 204
    assert response.content == b""
    assert response.headers.get("content-length") in (None, "0")
