"""Russian (and any extra language) pages, generated from the English pages.

How it works
- After the EN and ES pages are built, every English page is copied to /ru/<same path>,
  and each piece of visible text is swapped for its Russian translation from build/i18n/ru.json.
- Numbers are kept out of the translation keys ("$1,870 MXN · 90 min" -> "$# MXN · # min"),
  so prices and lengths synced from SimplyBook never break a translation.
- Text with no translation yet stays in English and is listed in build/i18n/ru-missing.json.
- Finally every page (EN, ES, RU) gets hreflang links for all three languages and an EN · ES · RU switch.
"""
import glob, html, json, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(os.path.dirname(ROOT), "site")
D = "https://www.theartspatulum.mx"
SKIP_PREFIX = ("/es/", "/ru/", "/assets/", "/.netlify/", "/team/", "/concierge/", "/conciergereg/", "/favicon", "/sitemap", "/llms", "/robots", "/apple-touch", "/404")
NUM = re.compile(r"\d[\d,.]*")

def norm(text):
    return NUM.sub("#", text), NUM.findall(text)

def load(lang):
    p = os.path.join(ROOT, "i18n", f"{lang}.json")
    return json.load(open(p, encoding="utf-8")) if os.path.exists(p) else {}

class Tr:
    def __init__(self, lang):
        d = load(lang)
        self.patterns = [(re.compile(a), b) for a, b in d.pop("_patterns", [])]
        self.keep = set(d.pop("_keep", []))
        self.d = d; self.missing = {}
    def lookup(self, key):
        if key in self.keep: return key
        if key in self.d: return self.d[key]
        for rx, tpl in self.patterns:            # e.g. "X at The Art Spa Tulum" -> "X в The Art Spa Tulum"
            m = rx.fullmatch(key)
            if m:
                parts = [self.lookup(g) for g in m.groups()]
                if all(x is not None for x in parts): return tpl.format(*parts)
        if key.endswith("…"):                     # shortened card text: reuse the full translation, shortened
            stem = key[:-1].rstrip()
            full = next((k for k in self.d if k.startswith(stem)), None)
            if full:
                t = self.d[full]; cut = t[: int(len(t) * len(stem) / max(len(full), 1)) + 8]
                return cut[: cut.rfind(" ")].rstrip(",;:—– ") + "…" if " " in cut else cut + "…"
        return None
    def __call__(self, text):
        s = text.strip()
        if not s or not re.search(r"[A-Za-z]", s): return text
        key, nums = norm(s)
        out = self.lookup(key)
        if out is None or out.count("#") != len(nums):
            if out is None: self.missing[key] = ""
            return text
        for n in nums: out = out.replace("#", n, 1)
        lead = text[: len(text) - len(text.lstrip())]; trail = text[len(text.rstrip()):]
        return lead + out + trail

def ru_path(p):
    if not p.startswith("/") or p.startswith(SKIP_PREFIX): return p
    return "/ru" + p

def rewrite_url(u):
    if u.startswith(D):
        rest = u[len(D):] or "/"
        if rest.startswith("/") and not rest.startswith(SKIP_PREFIX): return D + "/ru" + rest
        return u
    return ru_path(u) if u.startswith("/") and not u.startswith("//") else u

def tr_json(obj, tr):
    if isinstance(obj, dict):
        return {k: (v if k in ("@context", "@type", "@id", "telephone", "priceCurrency", "price", "email", "image", "logo", "sameAs", "hasMap", "latitude", "longitude", "postalCode", "addressCountry", "addressRegion", "addressLocality", "streetAddress", "openingHours", "opens", "closes", "dayOfWeek")
                    else (rewrite_url(v) if k in ("url", "item") and isinstance(v, str) else tr_json(v, tr))) for k, v in obj.items()}
    if isinstance(obj, list): return [tr_json(x, tr) for x in obj]
    if isinstance(obj, str): return rewrite_url(obj) if obj.startswith(D) else tr(obj)
    return obj

def translate_page(src, tr, lang):
    parts = re.split(r"(<script[^>]*>.*?</script>|<style[^>]*>.*?</style>)", src, flags=re.S)
    out = []
    for part in parts:
        if part.startswith("<script") and "ld+json" in part[:80]:
            head, body = part.split(">", 1); body = body[: -len("</script>")]
            try:
                data = tr_json(json.loads(body), tr)
                part = head + ">" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "</script>"
            except Exception: pass
            out.append(part); continue
        if part.startswith("<script") or part.startswith("<style"):
            out.append(part); continue
        # headings with an emphasised word are translated whole, for natural word order
        def head_tr(m):
            out = tr.d.get(m.group(3))
            return f"<{m.group(1)}{m.group(2)}>{out}</{m.group(1)}>" if out else m.group(0)
        part = re.sub(r"<(h1|h2|h3|p)([^>]*)>([^<]*<em>[^<]*</em>[^<]*)</\1>", head_tr, part)
        # visible text between tags
        part = re.sub(r">([^<>]+)<", lambda m: ">" + html.escape(tr(html.unescape(m.group(1))), quote=False) + "<", part)
        # attributes people or search engines read
        part = re.sub(r'(\s(?:alt|title|aria-label|placeholder)=")([^"]*)(")', lambda m: m.group(1) + html.escape(tr(html.unescape(m.group(2)))) + m.group(3), part)
        part = re.sub(r'(<meta (?:name="description"|property="og:(?:title|description)") content=")([^"]*)(")', lambda m: m.group(1) + html.escape(tr(html.unescape(m.group(2)))) + m.group(3), part)
        # links to our own pages -> /ru/
        part = re.sub(r'(\shref=")(/[^"]*)(")', lambda m: m.group(1) + ru_path(m.group(2)) + m.group(3), part)
        part = re.sub(r'(<link rel="canonical" href=")([^"]*)(")', lambda m: m.group(1) + rewrite_url(m.group(2)) + m.group(3), part)
        part = re.sub(r'(<meta property="og:url" content=")([^"]*)(")', lambda m: m.group(1) + rewrite_url(m.group(2)) + m.group(3), part)
        part = part.replace('<meta property="og:locale" content="en_US">', '<meta property="og:locale" content="ru_RU">')
        part = re.sub(r'<html lang="en"', f'<html lang="{lang}"', part, count=1)
        out.append(part)
    return "".join(out)

def en_pages():
    for f in glob.glob(os.path.join(SITE, "**", "index.html"), recursive=True):
        rel = "/" + os.path.relpath(os.path.dirname(f), SITE).replace(os.sep, "/") + "/"
        rel = "/" if rel == "/./" else rel
        if rel.startswith(SKIP_PREFIX): continue
        yield rel, f

def build(lang="ru"):
    tr = Tr(lang); n = 0
    for rel, f in en_pages():
        page = translate_page(open(f, encoding="utf-8").read(), tr, lang)
        dst = os.path.join(SITE, lang, rel.strip("/"), "index.html") if rel != "/" else os.path.join(SITE, lang, "index.html")
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, "w", encoding="utf-8").write(page); n += 1
    miss = sorted(tr.missing)
    json.dump(miss, open(os.path.join(ROOT, "i18n", f"{lang}-missing.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    return n, len(miss)

LABEL = {"en": "English", "es": "Español", "ru": "Русский"}

def finalize_all():
    """Every page: hreflang for EN/ES/RU and a three-language switch."""
    for f in glob.glob(os.path.join(SITE, "**", "*.html"), recursive=True):
        src = open(f, encoding="utf-8").read()
        m_en = re.search(r'<link rel="alternate" hreflang="en" href="([^"]+)">', src)
        m_es = re.search(r'<link rel="alternate" hreflang="es" href="([^"]+)">', src)
        if not (m_en and m_es): continue
        en_u, es_u = m_en.group(1), m_es.group(1)
        ru_u = rewrite_url(en_u)
        cur = re.search(r'<html lang="(\w+)"', src).group(1)
        block = (f'<link rel="alternate" hreflang="en" href="{en_u}">\n<link rel="alternate" hreflang="es" href="{es_u}">\n'
                 f'<link rel="alternate" hreflang="ru" href="{ru_u}">\n<link rel="alternate" hreflang="x-default" href="{en_u}">')
        src = re.sub(r'<link rel="alternate" hreflang="en"[^\n]*\n<link rel="alternate" hreflang="es"[^\n]*\n(?:<link rel="alternate" hreflang="ru"[^\n]*\n)?<link rel="alternate" hreflang="x-default"[^>]*>', block, src, count=1)
        paths = {"en": en_u[len(D):], "es": es_u[len(D):], "ru": ru_u[len(D):]}
        links = lambda cls_on: '<span class="sep">/</span>'.join(
            f'<a href="{paths[l]}" hreflang="{l}" lang="{l}" title="{LABEL[l]}"{" class=" + chr(34) + cls_on + chr(34) if l == cur else ""}>{l.upper()}</a>' for l in ("en", "es", "ru"))
        src = re.sub(r'<a class="lang-mobile"[^>]*>.*?</a>', f'<span class="lang-mobile">{links("on")}</span>', src, count=1, flags=re.S)
        src = re.sub(r'<a class="lang" [^>]*>[^<]*</a>', f'<span class="lang langs">{links("on")}</span>', src, count=1)
        open(f, "w", encoding="utf-8").write(src)

def sitemap_alts(en_p, es_p):
    ru_p = ru_path(en_p)
    alt = "".join(f'<xhtml:link rel="alternate" hreflang="{l}" href="{D}{p}"/>' for l, p in (("en", en_p), ("es", es_p), ("ru", ru_p), ("x-default", en_p)))
    return ru_p, alt
