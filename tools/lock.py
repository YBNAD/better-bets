"""Run after every edit to index.html: updates the security policy so only this exact script may run."""
import base64, hashlib, re
s = open("index.html", encoding="utf-8").read()
js = re.findall(r"<script>(.*?)</script>", s, re.S)
assert len(js) == 1, "expected one inline script"
h = base64.b64encode(hashlib.sha256(js[0].encode()).digest()).decode()
csp = (f"default-src 'none'; script-src 'sha256-{h}'; style-src 'unsafe-inline'; font-src 'self'; manifest-src 'self'; "
       "img-src 'self' https://a.espncdn.com; connect-src https://site.api.espn.com https://site.web.api.espn.com "
       "https://xanxwbfxiujutuxdjaug.supabase.co; base-uri 'none'; form-action 'none'; object-src 'none'")
s, n = re.subn(r'(http-equiv="Content-Security-Policy" content=")[^"]*', lambda m: m[1] + csp, s)
assert n == 1
open("index.html", "w", encoding="utf-8", newline="\n").write(s)
print("locked", h)
