#!/usr/bin/env python3
"""PITCH - automated football match prediction engine.

Free data sources only:
  * Livescore public API  -> fixtures, scores, competitions, results (history)
  * football-data.co.uk   -> real bookmaker odds (season files + fixtures.csv)

The engine builds statistical ratings from real results (Poisson / Dixon-Coles /
Bivariate Poisson attack-defence, form, Elo, TrueSkill-style Gaussian ratings),
blends them, calibrates the blend from its own settled misses, stores a
walk-forward replay and a live pre-match ledger, and writes the JSON files
that the static website reads.

No invented data: every number in data/ is computed from fetched results,
fetched odds, or from the stored pre-match forecasts.
"""
import argparse
import csv
import io
import json
import math
import sys
import time
import traceback
import unicodedata
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
EAT = timezone(timedelta(hours=3))
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
LS_URL = "https://prod-public-api.livescore.com/v1/api/app/date/soccer/{d}/0"
FD_FIX = "https://www.football-data.co.uk/fixtures.csv"
FD_SEASON = "https://www.football-data.co.uk/mmz4281/2627/{code}.csv"
FD_CODES = ["E0", "E1", "E2", "E3", "EC", "SC0", "SC1", "SC2", "SC3", "D1", "D2",
            "I1", "I2", "SP1", "SP2", "F1", "F2", "N1", "B1", "P1", "T1", "G1"]
MODELS = ["poisson", "dixon_coles", "bivariate", "form", "elo", "trueskill"]
PRIOR_W = [0.20, 0.20, 0.15, 0.15, 0.15, 0.15]
N = 10
FACT = [math.factorial(i) for i in range(N + 1)]
HISTORY_DAYS = 180


def now_utc():
    return datetime.now(timezone.utc)


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def clip(x, lo, hi):
    return lo if x < lo else (hi if x > hi else x)


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path, obj, compact=True):
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    if compact:
        txt = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
    else:
        txt = json.dumps(obj, indent=1, ensure_ascii=False)
    p.write_text(txt, encoding="utf-8")


def http_get(url, timeout=20, retries=2):
    last = None
    for a in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa
            last = e
            time.sleep(1.5 * (a + 1))
    raise last


# ----------------------------------------------------------------------------
# Fixtures / results (Livescore public API)
# ----------------------------------------------------------------------------
def fetch_ls(d):
    raw = http_get(LS_URL.format(d=d.strftime("%Y%m%d")))
    return json.loads(raw)


def toint(x):
    try:
        return int(str(x))
    except Exception:
        return None


def parse_ls(raw):
    out = []
    for st in raw.get("Stages") or []:
        country = (st.get("Cnm") or "").strip()
        league = (st.get("Snm") or "").strip()
        if not league:
            continue
        for ev in st.get("Events") or []:
            eid = str(ev.get("Eid") or "")
            if not eid:
                continue
            t1 = ev.get("T1") or []
            t2 = ev.get("T2") or []
            if not t1 or not t2:
                continue
            home = (t1[0].get("Nm") or "").strip()
            away = (t2[0].get("Nm") or "").strip()
            esd = str(ev.get("Esd") or "")
            if len(esd) < 14 or not home or not away:
                continue
            try:
                dt = datetime.strptime(esd[:14], "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            eps = str(ev.get("Eps") or "NS")
            hg, ag = toint(ev.get("Tr1")), toint(ev.get("Tr2"))
            hth, ath = toint(ev.get("Trh1")), toint(ev.get("Trh2"))
            if eps in ("FT", "AET") and hg is not None and ag is not None:
                status = "FT"
            elif eps in ("Postp.", "Canc.", "Abandoned", "Susp.", "Int.", "Delayed"):
                status = "OFF"
            elif eps == "NS":
                status = "NS"
            else:
                status = "LIVE"
            out.append({"id": eid, "t": dt, "c": [country, league], "h": home, "a": away,
                        "hg": hg, "ag": ag, "hth": hth, "ath": ath, "st": status})
    return out


def fetch_matches(dates, workers=3):
    seen = {}
    errors = []
    pending = list(dates)
    for attempt in range(4):
        failed = []
        def job(d):
            return d, fetch_ls(d)
        with ThreadPoolExecutor(max_workers=workers) as ex:
            futs = {ex.submit(job, d): d for d in pending}
            for f in as_completed(futs):
                d = futs[f]
                try:
                    _, raw = f.result()
                    for m in parse_ls(raw):
                        seen[m["id"]] = m
                except Exception as e:  # noqa
                    failed.append(d)
                    errors.append(d.isoformat() + ": " + str(e))
        if not failed:
            break
        pending = failed
        time.sleep(2 + 2 * attempt)
    return list(seen.values()), errors


# ----------------------------------------------------------------------------
# History store (monthly files)
# ----------------------------------------------------------------------------
def load_history():
    by_id = {}
    hd = DATA / "history"
    if not hd.exists():
        return by_id
    for f in sorted(hd.glob("*.json")):
        obj = read_json(f, {}) or {}
        comps = obj.get("c") or []
        for row in obj.get("m") or []:
            try:
                eid = str(row[0])
                if eid in by_id:
                    continue
                dt = datetime.strptime(row[1], "%Y-%m-%d").replace(tzinfo=timezone.utc)
                c = comps[int(row[2])]
                by_id[eid] = {"id": eid, "t": dt, "c": [c[0], c[1]], "h": row[3], "a": row[4],
                              "hg": row[5], "ag": row[6], "hth": row[7] if len(row) > 7 else None,
                              "ath": row[8] if len(row) > 8 else None, "st": "FT"}
            except Exception:
                continue
    return by_id


def save_history(by_id):
    hd = DATA / "history"
    hd.mkdir(parents=True, exist_ok=True)
    months = defaultdict(list)
    for m in by_id.values():
        if m.get("hg") is None or m.get("ag") is None:
            continue
        months[m["t"].strftime("%Y-%m")].append(m)
    for mo, ms in months.items():
        comps, cidx, rows = [], {}, []
        for m in sorted(ms, key=lambda x: (x["t"], x["id"])):
            key = (m["c"][0], m["c"][1])
            if key not in cidx:
                cidx[key] = len(comps)
                comps.append(list(key))
            rows.append([m["id"], m["t"].strftime("%Y-%m-%d"), cidx[key], m["h"], m["a"],
                         m["hg"], m["ag"], m.get("hth"), m.get("ath")])
        write_json(hd / (mo + ".json"), {"c": comps, "m": rows})
    for f in hd.glob("*.json"):
        if f.stem not in months:
            f.unlink()


# ----------------------------------------------------------------------------
# Team-name matching (football-data.co.uk names vs Livescore names)
# ----------------------------------------------------------------------------
ALIAS = {"man": "manchester", "nottm": "nottingham", "utd": "united", "wolves": "wolverhampton",
         "spurs": "tottenham", "psg": "paris saint germain", "sheff": "sheffield",
         "wed": "wednesday", "st": "saint", "gladbach": "monchengladbach", "qpr": "queens park rangers"}
STOP = {"fc", "afc", "cf", "sc", "ac", "club", "the", "fk", "bk", "sk", "if", "ff", "sv",
        "cd", "ud", "sd", "rc", "rcd", "ca", "de", "la", "le", "1"}


def tokens(name):
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode("ascii")
    s = s.lower().replace("&", " and ")
    s = s.replace("'", "").replace("’", "").replace("`", "").replace("´", "")
    for ch in ".()-/":
        s = s.replace(ch, " ")
    out = []
    for t in s.split():
        t = ALIAS.get(t, t)
        for part in t.split():
            if part and part not in STOP:
                out.append(part)
    return out


def tok_match(x, y):
    if x == y:
        return True
    if len(x) >= 3 and y.startswith(x):
        return True
    if len(y) >= 3 and x.startswith(y):
        return True
    if len(x) >= 4 and y.endswith(x):
        return True
    if len(y) >= 4 and x.endswith(y):
        return True
    return False


def names_match(fd_tokens, ls_tokens):
    if not fd_tokens or not ls_tokens:
        return False
    return all(any(tok_match(x, y) for y in ls_tokens) for x in fd_tokens)


# ----------------------------------------------------------------------------
# Odds (football-data.co.uk)
# ----------------------------------------------------------------------------
def parse_fd(text):
    rows = []
    try:
        rdr = csv.DictReader(io.StringIO(text))
    except Exception:
        return rows
    for r in rdr:
        try:
            parts = (r.get("Date") or "").strip().split("/")
            if len(parts) != 3:
                continue
            d = date(int(parts[2]), int(parts[1]), int(parts[0]))
        except Exception:
            continue
        home = (r.get("HomeTeam") or "").strip()
        away = (r.get("AwayTeam") or "").strip()
        if not home or not away:
            continue
        def f(k):
            try:
                v = float((r.get(k) or "").strip())
                return v if v > 1.01 else None
            except Exception:
                return None
        bk = {}
        for name, keys in (("b365", ("B365H", "B365D", "B365A")),
                           ("pinnacle", ("PSH", "PSD", "PSA")),
                           ("betfair", ("BFDH", "BFDD", "BFDA")),
                           ("betvictor", ("BVH", "BVD", "BVA")),
                           ("betway", ("BWH", "BWD", "BWA")),
                           ("sportingbet", ("SKBH", "SKBD", "SKBA")),
                           ("max", ("MaxH", "MaxD", "MaxA")),
                           ("avg", ("AvgH", "AvgD", "AvgA")),
                           ("betfair_ex", ("BFEH", "BFED", "BFEA"))):
            vals = [f(k) for k in keys]
            if name == "pinnacle" and not all(vals):
                vals = [f(k) for k in ("PPH", "PPD", "PPA")]
            if all(vals):
                bk[name] = vals
        ou = {}
        for name, ko, ku in (("b365", "B365>2.5", "B365<2.5"), ("avg", "Avg>2.5", "Avg<2.5"),
                             ("max", "Max>2.5", "Max<2.5"), ("betfair", "BFE>2.5", "BFE<2.5")):
            vo, vu = f(ko), f(ku)
            if vo and vu:
                ou[name] = [vo, vu]
        if not bk:
            continue
        rows.append({"d": d, "h": home, "a": away, "th": tokens(home), "ta": tokens(away),
                     "bk": bk, "ou": ou})
    return rows


def load_fd_rows(urls):
    rows = []
    def job(u):
        return parse_fd(http_get(u, timeout=25))
    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(job, urls):
            rows.extend(res)
    by_date = defaultdict(list)
    for r in rows:
        by_date[r["d"]].append(r)
    return by_date


def find_odds(by_date, home, away, d):
    if not by_date:
        return None
    ls_h, ls_a = tokens(home), tokens(away)
    for dd in (d, d - timedelta(days=1), d + timedelta(days=1)):
        for r in by_date.get(dd) or []:
            if names_match(r["th"], ls_h) and names_match(r["ta"], ls_a):
                return {"bk": r["bk"], "ou": r["ou"], "src": "football-data.co.uk"}
    return None


def enrich_odds_history(hist_by_id):
    """Attach real closing odds from football-data.co.uk season files to history ids."""
    od = read_json(DATA / "odds_history.json", None)
    if isinstance(od, dict) and od:
        return od
    try:
        by_date = load_fd_rows([FD_SEASON.format(code=c) for c in FD_CODES])
    except Exception as e:
        print("odds history skipped:", e)
        return {}
    out = {}
    for m in hist_by_id.values():
        o = find_odds(by_date, m["h"], m["a"], m["t"].date())
        if o:
            out[m["id"]] = o
    write_json(DATA / "odds_history.json", out)
    return out


# ----------------------------------------------------------------------------
# Statistical models
# ----------------------------------------------------------------------------
def ncdf(x):
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def pois(k, l):
    return math.exp(-l) * (l ** k) / FACT[k]


def norm_mat(M):
    s = sum(sum(r) for r in M)
    if s <= 0:
        return [[1.0 / N / N] * N for _ in range(N)]
    return [[c / s for c in r] for r in M]


def mat_pois(lh, la):
    ph = [pois(k, lh) for k in range(N)]
    pa = [pois(k, la) for k in range(N)]
    return norm_mat([[ph[i] * pa[j] for j in range(N)] for i in range(N)])


def mat_dc(lh, la, rho):
    M = mat_pois(lh, la)
    M[0][0] *= max(1 - lh * la * rho, 0.05)
    M[0][1] *= max(1 + lh * rho, 0.05)
    M[1][0] *= max(1 + la * rho, 0.05)
    M[1][1] *= max(1 - rho, 0.05)
    return norm_mat(M)


def mat_bp(lh, la, l3=0.10):
    l3 = min(l3, lh * 0.45, la * 0.45)
    l1, l2 = lh - l3, la - l3
    p1 = [pois(k, l1) for k in range(N)]
    p2 = [pois(k, l2) for k in range(N)]
    p3 = [pois(k, l3) for k in range(N)]
    M = [[0.0] * N for _ in range(N)]
    for i in range(N):
        for j in range(N):
            s = 0.0
            for k in range(min(i, j) + 1):
                s += p3[k] * p1[i - k] * p2[j - k]
            M[i][j] = s
    return norm_mat(M)


def probs_1x2(M):
    ph = sum(M[i][j] for i in range(N) for j in range(N) if i > j)
    pd = sum(M[i][i] for i in range(N))
    pa = sum(M[i][j] for i in range(N) for j in range(N) if i < j)
    s = ph + pd + pa
    return [ph / s, pd / s, pa / s]


def fit_models(hist_list, ref_dt):
    d0 = ref_dt - timedelta(days=HISTORY_DAYS)
    ms = [m for m in hist_list if m.get("hg") is not None and m.get("ag") is not None
          and d0 <= m["t"] < ref_dt]
    ms.sort(key=lambda m: (m["t"], m["id"]))
    ws = []
    tw = defaultdict(lambda: [0.0, 0.0, 0.0])
    gW = gH = gA = 0.0
    for m in ms:
        days = (ref_dt - m["t"]).total_seconds() / 86400.0
        w = 0.5 ** (days / 120.0)
        ws.append(w)
        d = tw[(m["c"][0], m["c"][1])]
        d[0] += w
        d[1] += w * m["hg"]
        d[2] += w * m["ag"]
        gW += w
        gH += w * m["hg"]
        gA += w * m["ag"]
    if gW <= 0:
        gW = 1.0
    gh0, ga0 = gH / gW, gA / gW
    mu_h, mu_a = {}, {}
    for ck, (t, sh, sa) in tw.items():
        mu_h[ck] = (sh + 12 * gh0) / (t + 12)
        mu_a[ck] = (sa + 12 * ga0) / (t + 12)

    def getmu(ck):
        return mu_h.get(ck, gh0), mu_a.get(ck, ga0)

    # --- Poisson attack / defence (iterative weighted fitting with shrinkage)
    att, dfn = {}, {}
    KAPPA = 8.0
    for _ in range(14):
        na, da, nd, dd = defaultdict(float), defaultdict(float), defaultdict(float), defaultdict(float)
        for m, w in zip(ms, ws):
            mh, ma = getmu((m["c"][0], m["c"][1]))
            h, a = m["h"], m["a"]
            ah, aa = att.get(h, 1.0), att.get(a, 1.0)
            dh, daa = dfn.get(h, 1.0), dfn.get(a, 1.0)
            na[h] += w * m["hg"]; da[h] += w * mh * daa
            na[a] += w * m["ag"]; da[a] += w * ma * dh
            nd[h] += w * m["ag"]; dd[h] += w * ma * aa
            nd[a] += w * m["hg"]; dd[a] += w * mh * ah
        teams = set(na) | set(nd)
        for t in teams:
            att[t] = clip((na.get(t, 0.0) + KAPPA) / (da.get(t, 0.0) + KAPPA), 0.35, 2.6)
            dfn[t] = clip((nd.get(t, 0.0) + KAPPA) / (dd.get(t, 0.0) + KAPPA), 0.35, 2.6)
        if teams:
            ma_ = sum(att[t] for t in teams) / len(teams)
            md_ = sum(dfn[t] for t in teams) / len(teams)
            if ma_ > 0 and md_ > 0:
                for t in teams:
                    att[t] /= ma_
                    dfn[t] /= md_

    # --- Dixon-Coles low-score dependence rho (recent 75 days)
    reff = ref_dt - timedelta(days=75)
    low = []
    for m, w in zip(ms, ws):
        if m["t"] < reff or m["hg"] > 1 or m["ag"] > 1:
            continue
        mh, ma = getmu((m["c"][0], m["c"][1]))
        lh = clip(mh * att.get(m["h"], 1.0) * dfn.get(m["a"], 1.0), 0.1, 5.0)
        la = clip(ma * att.get(m["a"], 1.0) * dfn.get(m["h"], 1.0), 0.1, 5.0)
        low.append((m["hg"], m["ag"], lh, la, w))
    rho = 0.0
    if len(low) >= 40:
        best = -1e18
        for r in [x / 100.0 for x in range(-20, 11, 2)]:
            s = 0.0
            for hg, ag, lh, la, w in low:
                if hg == 0 and ag == 0:
                    t = 1 - lh * la * r
                elif hg == 0 and ag == 1:
                    t = 1 + lh * r
                elif hg == 1 and ag == 0:
                    t = 1 + la * r
                else:
                    t = 1 - r
                s += w * math.log(max(t, 0.05))
            if s > best:
                best, rho = s, r

    # --- Elo with goal-difference margin, and goals-per-Elo slope fitted on history
    R = {}
    HFA = 60.0
    xs, ys, wts = [], [], []
    for m, w in zip(ms, ws):
        h, a = m["h"], m["a"]
        rh, ra = R.get(h, 1500.0), R.get(a, 1500.0)
        dr = rh + HFA - ra
        gd = m["hg"] - m["ag"]
        xs.append(dr); ys.append(gd); wts.append(w)
        e = 1.0 / (1.0 + 10 ** (-dr / 400.0))
        s = 1.0 if gd > 0 else (0.5 if gd == 0 else 0.0)
        k = min(20.0 * (1 + 0.5 * max(0, abs(gd) - 1)), 34.0)
        R[h] = rh + k * (s - e)
        R[a] = ra - k * (s - e)
    den = sum(w * x * x for x, w in zip(xs, wts))
    slope_elo = clip(sum(w * x * y for x, y, w in zip(xs, ys, wts)) / den, 0.001, 0.008) if den > 0 else 0.0035

    # --- TrueSkill-style Gaussian ratings (performance-difference model)
    MU, V = {}, {}
    beta = 25.0 / 6.0
    beta2 = beta * beta
    HTS = 1.0
    EPS = 0.35
    xs, ys, wts = [], [], []
    for m, w in zip(ms, ws):
        h, a = m["h"], m["a"]
        mh, ma = MU.get(h, 25.0), MU.get(a, 25.0)
        vh, va = V.get(h, (25.0 / 3.0) ** 2), V.get(a, (25.0 / 3.0) ** 2)
        d = mh + HTS - ma
        c = 2 * beta2 + vh + va
        sd = math.sqrt(c)
        gd = m["hg"] - m["ag"]
        xs.append(d); ys.append(gd); wts.append(w)
        pw = 1 - ncdf((EPS - d) / sd)
        pdr = ncdf((EPS - d) / sd) - ncdf((-EPS - d) / sd)
        e = pw + 0.5 * pdr
        s = 1.0 if gd > 0 else (0.5 if gd == 0 else 0.0)
        delta = s - e
        MU[h] = mh + (vh / c) * delta * 1.6
        MU[a] = ma - (va / c) * delta * 1.6
        V[h] = max(4.0, vh * (1 - (vh / c) * 0.35))
        V[a] = max(4.0, va * (1 - (va / c) * 0.35))
    den = sum(w * x * x for x, w in zip(xs, wts))
    slope_ts = clip(sum(w * x * y for x, y, w in zip(xs, ys, wts)) / den, 0.2, 1.4) if den > 0 else 0.6

    # --- Form (last 8 matches, venue adjusted, shrunk to league average)
    last = defaultdict(list)
    for m in ms:
        ck = (m["c"][0], m["c"][1])
        last[m["h"]].append((m["t"], "h", m["hg"], m["ag"], ck))
        last[m["a"]].append((m["t"], "a", m["ag"], m["hg"], ck))
    form = {}
    for t, arr in last.items():
        na_ = da_ = nd_ = dd_ = 0.0
        for i, (_dt, side, gf, ga, ck) in enumerate(reversed(arr[-8:])):
            w = 0.65 ** i
            mh, ma = getmu(ck)
            ms_ = mh if side == "h" else ma
            mo = ma if side == "h" else mh
            na_ += w * gf / max(ms_, 0.2)
            da_ += w
            nd_ += w * ga / max(mo, 0.2)
            dd_ += w
        form[t] = ((na_ + 3.0) / (da_ + 3.0), (nd_ + 3.0) / (dd_ + 3.0))

    return {"att": att, "dfn": dfn, "mu_h": mu_h, "mu_a": mu_a, "gh0": gh0, "ga0": ga0,
            "rho": rho, "elo": R, "ts": {t: (MU[t], V[t]) for t in MU}, "slope_elo": slope_elo,
            "slope_ts": slope_ts, "form": form, "hfa": HFA, "ts_hfa": HTS}


def model_lambdas(M, m):
    ck = (m["c"][0], m["c"][1])
    h, a = m["h"], m["a"]
    mh = M["mu_h"].get(ck, M["gh0"])
    ma = M["mu_a"].get(ck, M["ga0"])
    ah, aa = M["att"].get(h, 1.0), M["att"].get(a, 1.0)
    dh, da = M["dfn"].get(h, 1.0), M["dfn"].get(a, 1.0)
    lp = (clip(mh * ah * da, 0.12, 4.5), clip(ma * aa * dh, 0.12, 4.5))
    fh = M["form"].get(h, (1.0, 1.0))
    fa = M["form"].get(a, (1.0, 1.0))
    lf = (clip(mh * fh[0] * fa[1], 0.12, 4.5), clip(ma * fa[0] * fh[1], 0.12, 4.5))
    tot = mh + ma
    dr = M["elo"].get(h, 1500.0) + M["hfa"] - M["elo"].get(a, 1500.0)
    sup = clip(M["slope_elo"] * dr, -2.2, 2.2)
    le = (clip((tot + sup) / 2, 0.12, 4.5), clip((tot - sup) / 2, 0.12, 4.5))
    th = M["ts"].get(h, (25.0, 69.4))
    ta = M["ts"].get(a, (25.0, 69.4))
    sup2 = clip(M["slope_ts"] * (th[0] + M["ts_hfa"] - ta[0]), -2.2, 2.2)
    lt = (clip((tot + sup2) / 2, 0.12, 4.5), clip((tot - sup2) / 2, 0.12, 4.5))
    return {"poisson": lp, "dixon_coles": lp, "bivariate": lp, "form": lf,
            "elo": le, "trueskill": lt}


def default_cal():
    return {"T": 1.0, "b": [1.0, 1.0, 1.0], "w": list(PRIOR_W), "n": 0, "ll": None, "updates": []}


def calibrated_matrix(Mens, cal):
    raw = probs_1x2(Mens)
    T = cal.get("T", 1.0)
    b = cal.get("b", [1.0, 1.0, 1.0])
    q = [(max(raw[i], 1e-9) ** (1.0 / T)) * b[i] for i in range(3)]
    s = sum(q)
    q = [x / s for x in q]
    scale = [q[i] / max(raw[i], 1e-9) for i in range(3)]
    out = [[0.0] * N for _ in range(N)]
    for i in range(N):
        for j in range(N):
            cls = 0 if i > j else (1 if i == j else 2)
            out[i][j] = Mens[i][j] * scale[cls]
    return norm_mat(out)


def markets_from(M, lh, la):
    mk = []
    def add(k, p):
        mk.append([k, round(min(max(p, 0.0005), 0.9995), 4)])
    ph, pd, pa = probs_1x2(M)
    add("1x2_H", ph); add("1x2_D", pd); add("1x2_A", pa)
    add("dc_1X", ph + pd); add("dc_12", ph + pa); add("dc_X2", pd + pa)
    d1 = ph + pa
    add("dnb_H", ph / d1); add("dnb_A", pa / d1)
    for line in (0.5, 1.5, 2.5, 3.5, 4.5):
        po = sum(M[i][j] for i in range(N) for j in range(N) if i + j > line)
        add("ou_O%s" % line, po); add("ou_U%s" % line, 1 - po)
    btts = sum(M[i][j] for i in range(1, N) for j in range(1, N))
    add("btts_Y", btts); add("btts_N", 1 - btts)
    for line in (0.5, 1.5, 2.5):
        ho = sum(M[i][j] for i in range(N) for j in range(N) if i > line)
        ao = sum(M[i][j] for i in range(N) for j in range(N) if j > line)
        add("tth_O%s" % line, ho); add("tth_U%s" % line, 1 - ho)
        add("tta_O%s" % line, ao); add("tta_U%s" % line, 1 - ao)
    cells = sorted(((M[i][j], i, j) for i in range(6) for j in range(6)), reverse=True)[:8]
    for p, i, j in cells:
        add("cs_%d-%d" % (i, j), p)
    add("csy_H", sum(M[i][0] for i in range(N)))
    add("csy_A", sum(M[0][j] for j in range(N)))
    HM = mat_pois(lh * 0.44, la * 0.44)
    hh, hd, ha = probs_1x2(HM)
    add("ht_H", hh); add("ht_D", hd); add("ht_A", ha)
    for line in (0.5, 1.5):
        po = sum(HM[i][j] for i in range(N) for j in range(N) if i + j > line)
        add("htou_O%s" % line, po); add("htou_U%s" % line, 1 - po)
    even = sum(M[i][j] for i in range(N) for j in range(N) if (i + j) % 2 == 0)
    add("par_E", even); add("par_O", 1 - even)
    return mk


def predict_match(M, m, cal, odds=None):
    L = model_lambdas(M, m)
    mats = []
    for mid in MODELS:
        lh, la = L[mid]
        if mid == "dixon_coles":
            mats.append(mat_dc(lh, la, M["rho"]))
        elif mid == "bivariate":
            mats.append(mat_bp(lh, la))
        else:
            mats.append(mat_pois(lh, la))
    w = cal.get("w", PRIOR_W)
    Mens = norm_mat([[sum(w[k] * mats[k][i][j] for k in range(6)) for j in range(N)] for i in range(N)])
    elh = sum(w[k] * L[MODELS[k]][0] for k in range(6))
    ela = sum(w[k] * L[MODELS[k]][1] for k in range(6))
    CM = calibrated_matrix(Mens, cal)
    mk = markets_from(CM, elh, ela)
    pick = max(mk, key=lambda kv: kv[1])
    mp = [[round(v, 4) for v in probs_1x2(mat)] for mat in mats]
    e = {"id": m["id"], "t": iso(m["t"]), "c": m["c"], "h": m["h"], "a": m["a"],
         "st": m.get("st", "NS"), "res": None, "ht": None,
         "x": [round(elh, 3), round(ela, 3)],
         "p": [round(v, 4) for v in probs_1x2(CM)], "mk": mk, "pick": list(pick), "mp": mp}
    if odds:
        e["odds"] = odds
    return e


def settle_pick(key, hg, ag, hth=None, ath=None):
    try:
        mk, sel = key.split("_", 1)
    except ValueError:
        return None
    tot = hg + ag
    if mk == "1x2":
        return (hg > ag) if sel == "H" else ((hg == ag) if sel == "D" else (ag > hg))
    if mk == "dc":
        return {"1X": hg >= ag, "12": hg != ag, "X2": ag >= hg}[sel]
    if mk == "dnb":
        return (hg > ag) if sel == "H" else (ag > hg)
    if mk == "ou":
        line = float(sel[1:])
        return tot > line if sel[0] == "O" else tot < line
    if mk == "btts":
        return (hg > 0 and ag > 0) if sel == "Y" else not (hg > 0 and ag > 0)
    if mk == "tth":
        line = float(sel[1:])
        return hg > line if sel[0] == "O" else hg < line
    if mk == "tta":
        line = float(sel[1:])
        return ag > line if sel[0] == "O" else ag < line
    if mk == "cs":
        return sel == "%d-%d" % (hg, ag)
    if mk == "csy":
        return (ag == 0) if sel == "H" else (hg == 0)
    if mk == "par":
        return (tot % 2 == 0) if sel == "E" else (tot % 2 == 1)
    if mk == "ht":
        if hth is None or ath is None:
            return None
        return (hth > ath) if sel == "H" else ((hth == ath) if sel == "D" else (ath > hth))
    if mk == "htou":
        if hth is None or ath is None:
            return None
        line = float(sel[1:])
        return (hth + ath) > line if sel[0] == "O" else (hth + ath) < line
    return None


def market_group(key):
    mk, sel = key.split("_", 1)
    if mk in ("ou", "tth", "tta", "htou"):
        return mk + "_" + sel[1:]
    return mk


def entry_rows(entries):
    """Rows [ph,pd,pa,hg,ag, mp(18)] for calibration fitting."""
    rows = []
    for e in entries:
        if not e.get("res") or not e.get("mp"):
            continue
        mp = e["mp"]
        flat = [v for row in mp for v in row]
        rows.append([e["p"][0], e["p"][1], e["p"][2], e["res"][0], e["res"][1], flat])
    return rows


def fit_calibration(rows, base=None):
    base = base or default_cal()
    if len(rows) < 40:
        return dict(base, n=len(rows))
    n = len(rows)
    ll = [0.0] * 6
    for ph, pd, pa, hg, ag, mp in rows:
        y = 0 if hg > ag else (1 if hg == ag else 2)
        for k in range(6):
            ll[k] -= math.log(max(mp[k * 3 + y], 1e-6))
    lls = [x / n for x in ll]
    mn = min(lls)
    raw = [math.exp(-(x - mn) / 0.03) for x in lls]
    s = sum(raw)
    w = [min(max(x / s, 0.05), 0.40) for x in raw]
    s = sum(w)
    w = [x / s for x in w]
    best_loss, best_T, best_b = 1e18, 1.0, [1.0, 1.0, 1.0]
    for step in range(19):
        T = 0.70 + 0.05 * step
        b = [1.0, 1.0, 1.0]
        for _ in range(12):
            pred = [0.0, 0.0, 0.0]
            obs = [0.0, 0.0, 0.0]
            for ph, pd, pa, hg, ag, mp in rows:
                p = (ph, pd, pa)
                q = [(max(p[i], 1e-9) ** (1.0 / T)) * b[i] for i in range(3)]
                s = q[0] + q[1] + q[2]
                for i in range(3):
                    pred[i] += q[i] / s
                obs[0 if hg > ag else (1 if hg == ag else 2)] += 1
            for i in range(3):
                b[i] = clip(b[i] * (obs[i] + 1.0) / (pred[i] + 1.0), 0.4, 2.2)
        loss = 0.0
        for ph, pd, pa, hg, ag, mp in rows:
            p = (ph, pd, pa)
            q = [(max(p[i], 1e-9) ** (1.0 / T)) * b[i] for i in range(3)]
            s = q[0] + q[1] + q[2]
            y = 0 if hg > ag else (1 if hg == ag else 2)
            loss -= math.log(max(q[y] / s, 1e-9))
        if loss < best_loss:
            best_loss, best_T, best_b = loss, T, list(b)
    return {"T": round(best_T, 3), "b": [round(x, 4) for x in best_b],
            "w": [round(x, 4) for x in w], "n": n, "ll": round(best_loss / n, 4),
            "updates": list(base.get("updates") or [])}


# ----------------------------------------------------------------------------
# Day files
# ----------------------------------------------------------------------------
def day_path(d):
    return DATA / "days" / (d.isoformat() + ".json")


def load_all_days():
    out = []
    dd = DATA / "days"
    if not dd.exists():
        return out
    for f in sorted(dd.glob("*.json")):
        obj = read_json(f)
        if isinstance(obj, dict) and isinstance(obj.get("entries"), list):
            out.append(obj)
    return out


def save_day(d, src, entries, gen):
    entries = sorted(entries, key=lambda e: (e["t"], e["c"][0], e["c"][1], e["h"]))
    write_json(day_path(d), {"date": d.isoformat(), "src": src, "generated": gen, "entries": entries})


# ----------------------------------------------------------------------------
# Walk-forward replay
# ----------------------------------------------------------------------------
def run_replay(days, hist_by_id, odds_hist, now):
    all_ms = sorted(hist_by_id.values(), key=lambda m: (m["t"], m["id"]))
    by_day = defaultdict(list)
    for m in all_ms:
        by_day[(m["t"] + timedelta(hours=3)).date()].append(m)
    today_eat = now.astimezone(EAT).date()
    cal = default_cal()
    rows = []
    done = []
    for k in range(days, 0, -1):
        d = today_eat - timedelta(days=k)
        day_ms = by_day.get(d) or []
        if not day_ms:
            continue
        ref = datetime.combine(d, datetime.min.time(), tzinfo=EAT).astimezone(timezone.utc)
        hist_before = [m for m in all_ms if m["t"] < ref]
        if not hist_before:
            continue
        M = fit_models(hist_before, ref)
        entries = []
        for m in day_ms:
            e = predict_match(M, m, cal, odds_hist.get(m["id"]))
            e["st"] = "FT"
            e["res"] = [m["hg"], m["ag"]]
            e["ht"] = [m["hth"], m["ath"]] if m.get("hth") is not None and m.get("ath") is not None else None
            e["bt"] = True
            entries.append(e)
        rows.extend(entry_rows(entries))
        cal = fit_calibration(rows, cal)
        save_day(d, "replay", entries, iso(now))
        done.append((d, len(entries)))
    return done, cal, rows


# ----------------------------------------------------------------------------
# Performance aggregation
# ----------------------------------------------------------------------------
def agg():
    return {"n": 0, "hits": 0, "p_sum": 0.0, "brier": 0.0, "ll": 0.0}


def pct(a, b):
    return round(a / b, 4) if b else None


def build_performance(days, cal, hist_count, hist_comps, status_obj):
    out = {}
    market_stats = defaultdict(agg)
    league_stats = defaultdict(agg)
    bands = defaultdict(lambda: {"n": 0, "hits": 0, "p_sum": 0.0})
    model_stats = [agg() for _ in MODELS] + [agg()]
    bk_stats = defaultdict(lambda: {"n": 0, "overround": 0.0, "brier": 0.0, "ll": 0.0,
                                    "bets": 0, "wins": 0, "profit": 0.0, "odds_sum": 0.0})
    value_stats = {"bets": 0, "wins": 0, "profit": 0.0, "odds_sum": 0.0}
    pick_eval = {"n": 0, "hits": 0, "p_sum": 0.0, "excess": 0.0}
    daily = []
    live = agg()
    replay = agg()
    live_picks = {"n": 0, "hits": 0}
    replay_picks = {"n": 0, "hits": 0}
    all_comps = set()
    today_eat = now_eat = datetime.now(EAT).date()
    for day in days:
        src = day.get("src", "live")
        entries = day.get("entries") or []
        for e in entries:
            all_comps.add((e["c"][0], e["c"][1]))
        st = agg()
        pk = {"n": 0, "hits": 0}
        for e in entries:
            if e.get("res"):
                hg, ag = e["res"]
                hth, ath = (e.get("ht") or [None, None])
                y = 0 if hg > ag else (1 if hg == ag else 2)
                p = e["p"]
                br = sum((p[i] - (1.0 if i == y else 0.0)) ** 2 for i in range(3))
                ll = -math.log(max(p[y], 1e-6))
                for target in (st, live if src == "live" else replay):
                    target["n"] += 1
                    target["brier"] += br
                    target["ll"] += ll
                if e.get("mp"):
                    for k in range(6):
                        pp = e["mp"][k]
                        b2 = sum((pp[i] - (1.0 if i == y else 0.0)) ** 2 for i in range(3))
                        l2 = -math.log(max(pp[y], 1e-6))
                        tgt = model_stats[k]
                        tgt["n"] += 1
                        tgt["brier"] += b2
                        tgt["ll"] += l2
                    model_stats[6]["n"] += 1
                    model_stats[6]["brier"] += br
                    model_stats[6]["ll"] += ll
                # top pick
                pkey, pp_ = e["pick"][0], e["pick"][1]
                hit = settle_pick(pkey, hg, ag, hth, ath)
                if hit is not None:
                    for target in (st, live if src == "live" else replay):
                        target["hits"] += int(hit)
                        target["p_sum"] += pp_
                    tp = live_picks if src == "live" else replay_picks
                    tp["n"] += 1
                    tp["hits"] += int(hit)
                    pk["n"] += 1
                    pk["hits"] += int(hit)
                    lg = league_stats[(e["c"][0], e["c"][1])]
                    lg["n"] += 1; lg["hits"] += int(hit); lg["p_sum"] += pp_
                    b = "5" if pp_ < 0.6 else ("6" if pp_ < 0.7 else ("7" if pp_ < 0.8 else ("8" if pp_ < 0.9 else "9")))
                    bd = bands[b]
                    bd["n"] += 1; bd["hits"] += int(hit); bd["p_sum"] += pp_
                    pick_eval["n"] += 1; pick_eval["hits"] += int(hit); pick_eval["p_sum"] += pp_
                    pick_eval["excess"] += (1.0 if hit else 0.0) - pp_
                # every market group
                groups = defaultdict(list)
                for k_, v_ in e["mk"]:
                    groups[market_group(k_)].append((v_, k_))
                for g, arr in groups.items():
                    v_, k_ = max(arr)
                    hh = settle_pick(k_, hg, ag, hth, ath)
                    if hh is None:
                        continue
                    ms_ = market_stats[g]
                    ms_["n"] += 1; ms_["hits"] += int(hh); ms_["p_sum"] += v_
                    b_ = "5" if v_ < 0.6 else ("6" if v_ < 0.7 else ("7" if v_ < 0.8 else ("8" if v_ < 0.9 else "9")))
                    bd_ = bands[b_]
                    bd_["n"] += 1; bd_["hits"] += int(hh); bd_["p_sum"] += v_
                # odds / bookmakers value analysis
                odds = e.get("odds")
                if odds and src == "replay":
                    bk = odds.get("bk") or {}
                    for name, o in bk.items():
                        h_, d_, a_ = o
                        inv = [1 / h_, 1 / d_, 1 / a_]
                        ssum = sum(inv)
                        imp = [x / ssum for x in inv]
                        bs = bk_stats[name]
                        bs["n"] += 1
                        bs["overround"] += ssum - 1
                        bs["brier"] += sum((imp[i] - (1.0 if i == y else 0.0)) ** 2 for i in range(3))
                        bs["ll"] += -math.log(max(imp[y], 1e-6))
                    # best price across books for 1X2
                    best = []
                    for i in range(3):
                        vals = [o[i] for o in bk.values() if o[i]]
                        best.append(max(vals) if vals else None)
                    for i, s_ in enumerate(("1x2_H", "1x2_D", "1x2_A")):
                        if not best[i]:
                            continue
                        pv = dict((k_, v_) for k_, v_ in e["mk"]).get(s_)
                        if pv is None:
                            continue
                        edge = pv * best[i] - 1
                        bsv = bk_stats["best_price"]
                        bsv["n"] += 1
                        if edge >= 0.05:
                            bsv["bets"] += 1
                            bset = bset_ = None
                            win = (i == y)
                            bsv["wins"] += int(win)
                            bsv["profit"] += (best[i] - 1) if win else -1.0
                            bsv["odds_sum"] += best[i]
                            value_stats["bets"] += 1
                            value_stats["wins"] += int(win)
                            value_stats["profit"] += (best[i] - 1) if win else -1.0
                            value_stats["odds_sum"] += best[i]
                    # O/U 2.5 best price
                    ou = odds.get("ou") or {}
                    bo = max([v[0] for v in ou.values()] or [0]);
                    bu = max([v[1] for v in ou.values()] or [0])
                    mkd = dict((k_, v_) for k_, v_ in e["mk"])
                    for sel_, price_, prob_key in (("O", bo, "ou_O2.5"), ("U", bu, "ou_U2.5")):
                        if price_ and prob_key in mkd:
                            pv = mkd[prob_key]
                            bsv = bk_stats["best_price"]
                            bsv["n"] += 1
                            if pv * price_ - 1 >= 0.05:
                                win = (hg + ag > 2.5) if sel_ == "O" else (hg + ag < 2.5)
                                bsv["bets"] += 1
                                bsv["wins"] += int(win)
                                bsv["profit"] += (price_ - 1) if win else -1.0
                                bsv["odds_sum"] += price_
                                value_stats["bets"] += 1
                                value_stats["wins"] += int(win)
                                value_stats["profit"] += (price_ - 1) if win else -1.0
                                value_stats["odds_sum"] += price_
        if st["n"]:
            daily.append({"d": day["date"], "src": src, "n": st["n"],
                          "picks": pk["n"], "hits": pk["hits"],
                          "hit_rate": pct(pk["hits"], pk["n"]),
                          "brier": round(st["brier"] / st["n"], 4),
                          "logloss": round(st["ll"] / st["n"], 4)})
    def pack(a, picks=None):
        d = {"n": a["n"], "picks": picks["n"] if picks else 0, "hits": picks["hits"] if picks else 0,
             "misses": (picks["n"] - picks["hits"]) if picks else 0,
             "hit_rate": pct(picks["hits"], picks["n"]) if picks else None,
             "avg_pick_p": round(a["p_sum"] / picks["n"], 4) if picks and picks["n"] else None,
             "brier": round(a["brier"] / a["n"], 4) if a["n"] else None,
             "logloss": round(a["ll"] / a["n"], 4) if a["n"] else None}
        return d
    out["live"] = pack(live, live_picks)
    out["replay"] = pack(replay, replay_picks)
    comb = {"n": live["n"] + replay["n"], "hits": live["hits"] + replay["hits"],
            "p_sum": live["p_sum"] + replay["p_sum"], "brier": live["brier"] + replay["brier"],
            "ll": live["ll"] + replay["ll"]}
    out["combined"] = pack(comb, {"n": live_picks["n"] + replay_picks["n"],
                                  "hits": live_picks["hits"] + replay_picks["hits"]})
    out["pick_eval"] = {"n": pick_eval["n"], "hits": pick_eval["hits"],
                        "avg_p": round(pick_eval["p_sum"] / pick_eval["n"], 4) if pick_eval["n"] else None,
                        "excess": round(pick_eval["excess"] / pick_eval["n"], 4) if pick_eval["n"] else None}
    out["daily"] = sorted(daily, key=lambda x: x["d"])
    out["markets"] = sorted(
        [{"k": k, "n": v["n"], "hits": v["hits"], "rate": pct(v["hits"], v["n"]),
          "avg_p": round(v["p_sum"] / v["n"], 4) if v["n"] else None,
          "gap": round((v["hits"] / v["n"] - v["p_sum"] / v["n"]), 4) if v["n"] else None}
         for k, v in market_stats.items()], key=lambda x: (-x["n"], x["k"]))
    out["leagues"] = sorted(
        [{"c": [list(k)[0], list(k)[1]], "n": v["n"], "hits": v["hits"],
          "rate": pct(v["hits"], v["n"]), "avg_p": round(v["p_sum"] / v["n"], 4) if v["n"] else None}
         for k, v in league_stats.items()], key=lambda x: (-x["n"], x["c"][0]))
    bnames = {"5": "50–60%", "6": "60–70%", "7": "70–80%", "8": "80–90%", "9": "90–100%"}
    out["calibration"] = {
        "bands": [{"band": bnames[k], "n": bands[k]["n"], "hits": bands[k]["hits"],
                   "avg_p": round(bands[k]["p_sum"] / bands[k]["n"], 4),
                   "rate": pct(bands[k]["hits"], bands[k]["n"])} for k in sorted(bands)],
        "T": cal.get("T", 1.0), "b": cal.get("b", [1, 1, 1]),
        "w": dict(zip(MODELS, cal.get("w", PRIOR_W))), "n": cal.get("n", 0),
        "ll": cal.get("ll"), "updates": (cal.get("updates") or [])[-12:]}
    out["models"] = [{"id": MODELS[i] if i < 6 else "ensemble",
                      "n": model_stats[i]["n"] if i < 6 else model_stats[6]["n"],
                      "ll": round(model_stats[i]["ll"] / model_stats[i]["n"], 4) if model_stats[i]["n"] else None,
                      "brier": round(model_stats[i]["brier"] / model_stats[i]["n"], 4) if model_stats[i]["n"] else None,
                      "weight": (cal.get("w", PRIOR_W)[i] if i < 6 else None)} for i in range(7)]
    bks = []
    for name, v in bk_stats.items():
        bks.append({"name": name,
                    "n": v["n"] if name == "best_price" else v["n"] // 3 * 1,
                    "overround": round(v["overround"] / max(1, v["n"] // 3 if name != "best_price" else v["n"]), 4),
                    "brier": round(v["brier"] / v["n"], 4) if v["n"] and name != "best_price" else None,
                    "logloss": round(v["ll"] / v["n"], 4) if v["n"] and name != "best_price" else None,
                    "bets": v["bets"], "wins": v["wins"],
                    "profit": round(v["profit"], 2),
                    "roi": round(v["profit"] / v["bets"], 4) if v["bets"] else None,
                    "avg_odds": round(v["odds_sum"] / max(1, v["bets"]), 3) if v["bets"] else None})
    out["bookmakers"] = sorted(bks, key=lambda x: (x["name"] != "best_price", -x["n"]))
    out["value"] = {"bets": value_stats["bets"], "wins": value_stats["wins"],
                    "profit": round(value_stats["profit"], 2),
                    "roi": round(value_stats["profit"] / value_stats["bets"], 4) if value_stats["bets"] else None,
                    "avg_odds": round(value_stats["odds_sum"] / value_stats["bets"], 3) if value_stats["bets"] else None,
                    "hit_rate": pct(value_stats["wins"], value_stats["bets"])}
    out["coverage"] = {"comps_days": len(all_comps), "history_matches": hist_count,
                       "history_comps": hist_comps,
                       "odds_matches": sum(1 for d in days for e in d.get("entries", []) if e.get("odds") and e.get("res")),
                       "days": len(days)}
    out["status"] = status_obj
    out["generated"] = iso(now_utc())
    return out


# ----------------------------------------------------------------------------
# Main run
# ----------------------------------------------------------------------------
def run(args):
    t0 = time.time()
    now = now_utc()
    today_eat = now.astimezone(EAT).date()
    status = {"last_run": iso(now), "ok": True, "sources": {}, "errors": [], "backfill": args.backfill}

    # A full backfill rebuilds live forecasts and odds from scratch
    if args.backfill > 0:
        dd = DATA / "days"
        if dd.exists():
            for f in dd.glob("*.json"):
                obj = read_json(f, {}) or {}
                if obj.get("src") == "live" and obj.get("date", "") >= today_eat.isoformat():
                    f.unlink()
        p_od = DATA / "odds_history.json"
        if p_od.exists():
            p_od.unlink()

    # 1. load history + fetch window
    hist = load_history()
    hist_before = len(hist)
    back = args.backfill if args.backfill > 0 else 0
    dates = [today_eat - timedelta(days=k) for k in range(back, 1, -1)] if back > 0 else []
    dates += [today_eat + timedelta(days=k) for k in range(-3, 5)]
    dates = sorted(set(dates))
    fetched, errs = fetch_matches(dates)
    status["sources"]["livescore"] = {"dates": len(dates), "matches": len(fetched), "errors": len(errs)}
    status["errors"].extend(errs[:5])
    fetched_by_id = {m["id"]: m for m in fetched}
    for m in fetched:
        if m["st"] == "FT" and m["hg"] is not None and m["ag"] is not None:
            hist[m["id"]] = m
    # trim history
    cutoff = now - timedelta(days=HISTORY_DAYS + 20)
    hist = {k: v for k, v in hist.items() if v["t"] >= cutoff}
    save_history(hist)
    status["history"] = {"matches": len(hist), "added": len(hist) - hist_before}
    all_hist = sorted(hist.values(), key=lambda m: (m["t"], m["id"]))
    hist_comps = len(set((m["c"][0], m["c"][1]) for m in all_hist))

    # 2. odds
    try:
        od_hist = enrich_odds_history(hist)
    except Exception as e:
        od_hist = {}
        status["errors"].append("odds-history: " + str(e))
    try:
        fd_by_date = load_fd_rows([FD_FIX])
        status["sources"]["football_data"] = {"fixtures_rows": sum(len(v) for v in fd_by_date.values())}
    except Exception as e:
        fd_by_date = {}
        status["errors"].append("football-data fixtures: " + str(e))

    # 3. walk-forward replay (only on backfill or when no replay exists)
    existing_days = load_all_days()
    have_replay = any(d.get("src") == "replay" for d in existing_days)
    now_iso = iso(now_utc())
    if args.backfill > 0 or not have_replay:
        done, cal_r, rows = run_replay(args.replay_days, hist, od_hist, now)
        status["replay"] = {"days": len(done), "matches": sum(n for _, n in done)}
    # rows for calibration from stored replay days
    existing_days = load_all_days()
    rows = []
    for d in existing_days:
        if d.get("src") == "replay":
            rows.extend(entry_rows(d.get("entries") or []))
    cal_prev = read_json(DATA / "calibration.json", None) or default_cal()
    cal = fit_calibration(rows, cal_prev)
    cal["updates"] = list(cal_prev.get("updates") or [])

    # 4. live predictions + settlement on day files
    by_eat_day = defaultdict(list)
    for m in fetched:
        by_eat_day[(m["t"] + timedelta(hours=3)).date()].append(m)
    live_days = [d for d in existing_days if d.get("src") == "live"]
    live_map = {day["date"]: day for day in live_days}
    # history fallback for results of older live entries
    hist_fallback = {k: v for k, v in hist.items()}
    new_preds = 0
    for d in sorted(set(list(by_eat_day.keys()) + [date.fromisoformat(k) for k in live_map])):
        if d < today_eat - timedelta(days=2) or d > today_eat + timedelta(days=4):
            continue
        day = live_map.get(d.isoformat())
        entries = list(day["entries"]) if day else []
        emap = {e["id"]: e for e in entries}
        pending = []
        for m in by_eat_day.get(d) or []:
            if m["id"] in emap:
                e = emap[m["id"]]
                if m["st"] == "FT" and m["hg"] is not None and e.get("res") is None:
                    e["st"] = "FT"
                    e["res"] = [m["hg"], m["ag"]]
                    e["ht"] = [m["hth"], m["ath"]] if m.get("hth") is not None and m.get("ath") is not None else None
                elif m["st"] in ("LIVE", "OFF", "NS") and e.get("res") is None:
                    e["st"] = m["st"]
                continue
            if m["st"] != "NS" or m["t"] <= now:
                continue  # no pre-match forecast possible
            pending.append(m)
        if entries or pending:
            live_map[d.isoformat()] = {"date": d.isoformat(), "src": "live",
                                       "generated": now_iso, "entries": entries, "_pending": pending}
        else:
            live_map.pop(d.isoformat(), None)

    # fit ratings once for all new live predictions
    pending_days = [k for k, v in live_map.items() if v.get("_pending")]
    if pending_days:
        M = fit_models(all_hist, now)
        for k in pending_days:
            day = live_map[k]
            entries = day["entries"]
            for m in day["_pending"]:
                odds = find_odds(fd_by_date, m["h"], m["a"], m["t"].date())
                e = predict_match(M, m, cal, odds)
                entries.append(e)
                new_preds += 1
            day["_pending"] = []
    status["live"] = {"new_predictions": new_preds}

    # write live day files
    for k, day in live_map.items():
        entries = day.get("entries") or []
        if not entries:
            continue
        save_day(date.fromisoformat(k), "live", entries, now_iso)

    # 5. refit calibration with replay + newly settled live entries
    days = load_all_days()
    rows_all = []
    for d in days:
        if d.get("src") == "replay" or d.get("src") == "live":
            rows_all.extend(entry_rows(d.get("entries") or []))
    cal_new = fit_calibration(rows_all, cal)
    prevT, prevB, prevW, prevN = cal_prev.get("T", 1.0), cal_prev.get("b", [1, 1, 1]), cal_prev.get("w", PRIOR_W), cal_prev.get("n", 0)
    changed = (abs(cal_new["T"] - prevT) > 1e-6 or any(abs(cal_new["b"][i] - prevB[i]) > 1e-3 for i in range(3))
               or any(abs(cal_new["w"][i] - prevW[i]) > 1e-3 for i in range(6)))
    updates = list(cal_prev.get("updates") or [])
    if changed and cal_new["n"] >= 40:
        updates.append({"at": now_iso, "n": cal_new["n"], "T": cal_new["T"], "b": cal_new["b"],
                        "w": cal_new["w"], "ll": cal_new["ll"], "prev_T": prevT,
                        "prev_b": prevB, "prev_w": prevW,
                        "new_settled": max(0, cal_new["n"] - prevN)})
        updates = updates[-40:]
    elif not updates and cal_new["n"] >= 40:
        updates.append({"at": now_iso, "n": cal_new["n"], "T": cal_new["T"], "b": cal_new["b"],
                        "w": cal_new["w"], "ll": cal_new["ll"], "prev_T": prevT, "prev_b": prevB,
                        "prev_w": prevW, "new_settled": cal_new["n"]})
    cal_new["updates"] = updates
    write_json(DATA / "calibration.json", cal_new)

    # 6. performance + index + status
    status["duration_s"] = round(time.time() - t0, 1)
    perf = build_performance(days, cal_new, len(hist), hist_comps, status)
    write_json(DATA / "performance.json", perf)
    dates_index = []
    comps_count = defaultdict(int)
    for d in days:
        es = d.get("entries") or []
        for e in es:
            comps_count[e["c"][0] + "|" + e["c"][1]] += 1
        dates_index.append({"d": d["date"], "src": d.get("src"),
                            "n": len(es), "settled": sum(1 for e in es if e.get("res"))})
    comps_list = [{"k": k, "n": v} for k, v in sorted(comps_count.items(), key=lambda kv: (-kv[1], kv[0]))]
    idx = {"generated": now_iso, "today_eat": today_eat.isoformat(),
           "dates": sorted(dates_index, key=lambda x: x["d"]),
           "comps": comps_list,
           "history": {"matches": len(hist), "comps": hist_comps,
                       "from": all_hist[0]["t"].strftime("%Y-%m-%d") if all_hist else None,
                       "to": all_hist[-1]["t"].strftime("%Y-%m-%d") if all_hist else None},
           "calibration": {"T": cal_new["T"], "n": cal_new["n"], "ll": cal_new["ll"]}}
    write_json(DATA / "index.json", idx)
    write_json(DATA / "status.json", status)
    print("run ok:", json.dumps({k: status[k] for k in ("history", "replay", "live", "duration_s", "errors") if k in status}))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--backfill", type=int, default=0, help="days of history to fetch and replay")
    ap.add_argument("--replay-days", type=int, default=10)
    ap.add_argument("--mark-failed", action="store_true")
    args = ap.parse_args()
    if args.mark_failed:
        st = read_json(DATA / "status.json", {}) or {}
        st["ok"] = False
        st["last_run"] = iso(now_utc())
        st.setdefault("errors", []).append("workflow step failed")
        write_json(DATA / "status.json", st)
        return
    try:
        run(args)
    except Exception as e:  # noqa
        traceback.print_exc()
        st = read_json(DATA / "status.json", {}) or {}
        st["ok"] = False
        st["last_run"] = iso(now_utc())
        st.setdefault("errors", []).append(repr(e))
        write_json(DATA / "status.json", st)
        sys.exit(1)


if __name__ == "__main__":
    main()
