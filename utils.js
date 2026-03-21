class CliError extends Error {
  constructor(code, message, hint) {
    const full = `[${code}] ${message}${hint ? `\nHint: ${hint}` : ''}`;
    super(full);
    this.name = 'CliError';
    this.code = code;
    this.hint = hint;
  }
}
const API_BASE = "https://kyfw.12306.cn";
const SEARCH_API_BASE = "https://search.12306.cn";
const WEB_URL = "https://www.12306.cn/index/";
const LCQUERY_INIT_URL = "https://kyfw.12306.cn/otn/lcQuery/init";
const STATION_LEGACY_JS = "https://kyfw.12306.cn/otn/resources/js/framework/station_name.js";
const DEFAULT_TIMEOUT_MS = 15e3;
const DEFAULT_HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  accept: "*/*"
};
const MISSING_STATIONS = [
  {
    station_id: "@cdd",
    station_name: "\u6210  \u90FD\u4E1C",
    station_code: "WEI",
    station_pinyin: "chengdudong",
    station_short: "cdd",
    station_index: "",
    code: "1707",
    city: "\u6210\u90FD",
    r1: "",
    r2: ""
  }
];
let stationIndexesCache = null;
let lcQueryPathCache = null;
let cookieCache = null;
function fetchWithTimeout(url, init, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}
function mergeHeaders(a, b) {
  return { ...a ?? {}, ...b ?? {} };
}
function parseStationData(rawData) {
  const out = {};
  const arr = rawData.split("|");
  for (let i = 0; i + 9 < arr.length; i += 10) {
    const row = {
      station_id: arr[i] ?? "",
      station_name: arr[i + 1] ?? "",
      station_code: arr[i + 2] ?? "",
      station_pinyin: arr[i + 3] ?? "",
      station_short: arr[i + 4] ?? "",
      station_index: arr[i + 5] ?? "",
      code: arr[i + 6] ?? "",
      city: arr[i + 7] ?? "",
      r1: arr[i + 8] ?? "",
      r2: arr[i + 9] ?? ""
    };
    if (row.station_code) out[row.station_code] = row;
  }
  for (const station of MISSING_STATIONS) {
    if (!out[station.station_code]) out[station.station_code] = station;
  }
  return out;
}
function buildStationIndexes(byCode) {
  const byName = {};
  const byCityMain = {};
  const byCityAll = {};
  for (const station of Object.values(byCode)) {
    if (!byName[station.station_name]) byName[station.station_name] = station;
    if (!byCityAll[station.city]) byCityAll[station.city] = [];
    byCityAll[station.city].push(station);
  }
  for (const [city, stations] of Object.entries(byCityAll)) {
    const exact = stations.find((s) => s.station_name === city);
    byCityMain[city] = exact ?? stations[0];
  }
  return { byCode, byName, byCityMain, byCityAll };
}
function normalizeStationInput(value) {
  const trimmed = value.trim();
  return trimmed.endsWith("\u7AD9") ? trimmed.slice(0, -1) : trimmed;
}
function normalizeSeat(v) {
  if (!v || v === "" || v === "--") return "--";
  return v;
}
function parseDateYYYYMMDD(v) {
  const y = Number(v.slice(0, 4));
  const m = Number(v.slice(4, 6));
  const d = Number(v.slice(6, 8));
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) {
    throw new CliError("INVALID_ARG", `Invalid train date: ${v}`, "Use YYYYMMDD format");
  }
  return dt;
}
function parseDurationMinutes(v) {
  const m = v.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return Number.MAX_SAFE_INTEGER;
  return Number(m[1]) * 60 + Number(m[2]);
}
function calcArriveDate(startDateYYYYMMDD, startTime, lishi) {
  const start = parseDateYYYYMMDD(startDateYYYYMMDD);
  const [sh, sm] = startTime.split(":").map((x) => Number(x));
  const [dh, dm] = lishi.split(":").map((x) => Number(x));
  if ([sh, sm, dh, dm].some((x) => Number.isNaN(x))) return "";
  start.setHours(sh, sm, 0, 0);
  start.setMinutes(start.getMinutes() + dh * 60 + dm);
  const y = start.getFullYear();
  const m = String(start.getMonth() + 1).padStart(2, "0");
  const d = String(start.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function parseHourFromTime(v) {
  const m = v.match(/(\d{2}):(\d{2})/);
  if (!m) return -1;
  return Number(m[1]);
}
function parseComparableDateTime(v) {
  const t = Date.parse(v.replace(" ", "T"));
  return Number.isNaN(t) ? Number.MAX_SAFE_INTEGER : t;
}
async function requestText(url, headers) {
  const res = await fetchWithTimeout(url, { headers: mergeHeaders(DEFAULT_HEADERS, headers) });
  if (!res.ok) {
    throw new CliError("FETCH_ERROR", `12306 request failed: ${res.status} ${res.statusText}`, `URL: ${url}`);
  }
  return res.text();
}
async function requestJson(url, params, headers) {
  const finalUrl = params ? `${url}?${params.toString()}` : url;
  const res = await fetchWithTimeout(finalUrl, { method: "GET", headers: mergeHeaders(DEFAULT_HEADERS, headers) });
  if (!res.ok) {
    throw new CliError("FETCH_ERROR", `12306 API failed: ${res.status} ${res.statusText}`, `URL: ${finalUrl}`);
  }
  try {
    return await res.json();
  } catch {
    const text = await res.text();
    throw new CliError("FETCH_ERROR", "12306 returned non-JSON response", text.slice(0, 180));
  }
}
function parseCookiesFromResponse(res) {
  const out = {};
  const anyHeaders = res.headers;
  const list = typeof anyHeaders.getSetCookie === "function" ? anyHeaders.getSetCookie() : (() => {
    const one = res.headers.get("set-cookie");
    return one ? [one] : [];
  })();
  for (const cookie of list) {
    const pair = cookie.split(";")[0] ?? "";
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}
function formatCookies(cookies) {
  return Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ");
}
async function loadStationIndexes() {
  if (stationIndexesCache) return stationIndexesCache;
  try {
    const legacyJs = await requestText(STATION_LEGACY_JS, { referer: WEB_URL });
    const legacyMatch = legacyJs.match(/var\s+station_names\s*=\s*'([^']+)'/);
    if (legacyMatch?.[1]) {
      stationIndexesCache = buildStationIndexes(parseStationData(legacyMatch[1]));
      return stationIndexesCache;
    }
  } catch {
  }
  const html = await requestText(WEB_URL, { referer: WEB_URL });
  const match = html.match(/(\/script\/core\/common\/station_name[^"']+?\.js)/);
  if (!match?.[1]) {
    throw new CliError("FETCH_ERROR", "Failed to locate station_name script from 12306 index page");
  }
  const stationJsUrl = new URL(match[1], WEB_URL).toString();
  const js = await requestText(stationJsUrl, { referer: WEB_URL });
  const m = js.match(/var\s+station_names\s*=\s*'([^']+)'/);
  if (!m?.[1]) {
    throw new CliError("FETCH_ERROR", "Failed to parse station_names payload");
  }
  stationIndexesCache = buildStationIndexes(parseStationData(m[1]));
  return stationIndexesCache;
}
async function getStations() {
  const idx = await loadStationIndexes();
  return idx.byCode;
}
async function resolveStationCode(input) {
  const idx = await loadStationIndexes();
  const raw = input.trim();
  if (!raw) {
    throw new CliError("INVALID_ARG", "Station is required");
  }
  const maybeCode = raw.toUpperCase();
  if (/^[A-Z]{2,5}$/.test(maybeCode) && idx.byCode[maybeCode]) {
    const s = idx.byCode[maybeCode];
    return { code: s.station_code, name: s.station_name, city: s.city };
  }
  const normalized = normalizeStationInput(raw);
  const exactByName = idx.byName[normalized];
  if (exactByName) {
    return { code: exactByName.station_code, name: exactByName.station_name, city: exactByName.city };
  }
  const byCityMain = idx.byCityMain[normalized];
  if (byCityMain) {
    return { code: byCityMain.station_code, name: byCityMain.station_name, city: byCityMain.city };
  }
  const byCityFallback = idx.byCityAll[normalized]?.[0];
  if (byCityFallback) {
    return { code: byCityFallback.station_code, name: byCityFallback.station_name, city: byCityFallback.city };
  }
  throw new CliError("INVALID_ARG", `Station not found: ${input}`, "Use Chinese station/city name or station code (e.g. BJP, SHH)");
}
async function queryStationCodeRows(queries) {
  const parts = queries.split("|").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new CliError("INVALID_ARG", "No station query provided", "Example: --query \u5317\u4EAC|\u4E0A\u6D77\u8679\u6865|BJP");
  }
  const rows = [];
  for (const q of parts) {
    const r = await resolveStationCode(q);
    rows.push({ query: q, station_name: r.name, station_code: r.code, city: r.city });
  }
  return rows;
}
async function queryStationsInCity(city) {
  const idx = await loadStationIndexes();
  const c = city.trim();
  const list = idx.byCityAll[c] ?? [];
  if (list.length === 0) {
    throw new CliError("INVALID_ARG", `City not found: ${city}`);
  }
  return list.map((s) => ({ city: s.city, station_name: s.station_name, station_code: s.station_code }));
}
async function queryCityMainCodes(citys) {
  const idx = await loadStationIndexes();
  const parts = citys.split("|").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw new CliError("INVALID_ARG", "No city query provided", "Example: --citys \u5317\u4EAC|\u4E0A\u6D77");
  }
  return parts.map((q) => {
    const s = idx.byCityMain[q];
    if (!s) return { query: q, station_name: "", station_code: "", city: q, error: "\u672A\u68C0\u7D22\u5230\u57CE\u5E02" };
    return { query: q, station_name: s.station_name, station_code: s.station_code, city: s.city };
  });
}
async function queryStationCodesByNames(names) {
  const idx = await loadStationIndexes();
  const parts = names.split("|").map((x) => normalizeStationInput(x)).filter(Boolean);
  if (parts.length === 0) {
    throw new CliError("INVALID_ARG", "No station names provided", "Example: --names \u5317\u4EAC\u5357|\u4E0A\u6D77\u8679\u6865");
  }
  return parts.map((q) => {
    const s = idx.byName[q];
    if (!s) return { query: q, station_name: "", station_code: "", city: "", error: "\u672A\u68C0\u7D22\u5230\u8F66\u7AD9" };
    return { query: q, station_name: s.station_name, station_code: s.station_code, city: s.city };
  });
}
async function queryStationByTelecode(code) {
  const idx = await loadStationIndexes();
  const c = code.trim().toUpperCase();
  const station = idx.byCode[c];
  if (!station) {
    throw new CliError("INVALID_ARG", `Station telecode not found: ${code}`);
  }
  return station;
}
async function getCookieHeader(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cookieCache && cookieCache.expiresAt > now) {
    return cookieCache.value;
  }
  const initUrl = `${API_BASE}/otn/leftTicket/init`;
  const res = await fetchWithTimeout(initUrl, {
    headers: mergeHeaders(DEFAULT_HEADERS, { referer: "https://kyfw.12306.cn/otn/leftTicket/init" })
  });
  if (!res.ok) {
    throw new CliError("FETCH_ERROR", `Failed to get cookie from 12306: ${res.status} ${res.statusText}`);
  }
  const cookies = parseCookiesFromResponse(res);
  if (Object.keys(cookies).length === 0) {
    throw new CliError("FETCH_ERROR", "Failed to parse cookie from 12306 response");
  }
  const value = formatCookies(cookies);
  cookieCache = { value, expiresAt: now + 2 * 60 * 1e3 };
  return value;
}
function asArray(v) {
  return Array.isArray(v) ? v : [];
}
function supportsTrainFlag(trainCode, flag, dwFlagText) {
  const code = trainCode.toUpperCase();
  switch (flag) {
    case "G":
      return code.startsWith("G") || code.startsWith("C");
    case "D":
      return code.startsWith("D");
    case "Z":
      return code.startsWith("Z");
    case "T":
      return code.startsWith("T");
    case "K":
      return code.startsWith("K");
    case "O":
      return !(code.startsWith("G") || code.startsWith("C") || code.startsWith("D") || code.startsWith("Z") || code.startsWith("T") || code.startsWith("K"));
    case "F":
      return (dwFlagText ?? "").includes("\u590D\u5174\u53F7");
    case "S":
      return (dwFlagText ?? "").includes("\u667A\u80FD\u52A8\u8F66\u7EC4");
    default:
      return true;
  }
}
function applyCommonFilters(rows, opts, getTrainCode, getDwFlagText, trainFilterFlags) {
  let out = [...rows];
  const flags = (trainFilterFlags ?? "").trim().toUpperCase();
  if (flags) {
    out = out.filter((r) => {
      const trainCode = getTrainCode(r);
      const dw = getDwFlagText(r);
      for (const f of flags) {
        if (!supportsTrainFlag(trainCode, f, dw)) return false;
      }
      return true;
    });
  }
  const earliest = Number.isFinite(opts.earliestStartTime) ? Number(opts.earliestStartTime) : 0;
  const latest = Number.isFinite(opts.latestStartTime) ? Number(opts.latestStartTime) : 24;
  out = out.filter((r) => {
    const h = parseHourFromTime(r.start_time);
    return h >= earliest && h < latest;
  });
  const sortFlag = (opts.sortFlag ?? "").trim();
  if (sortFlag === "startTime") {
    out.sort((a, b) => parseComparableDateTime(a.start_time) - parseComparableDateTime(b.start_time));
  } else if (sortFlag === "arriveTime") {
    out.sort((a, b) => parseComparableDateTime(a.arrive_time) - parseComparableDateTime(b.arrive_time));
  } else if (sortFlag === "duration") {
    out.sort((a, b) => parseDurationMinutes(a.duration) - parseDurationMinutes(b.duration));
  }
  if (opts.sortReverse) out.reverse();
  const limitedNum = Number(opts.limitedNum ?? 0);
  if (limitedNum > 0) out = out.slice(0, limitedNum);
  return out;
}
async function queryTickets(opts) {
  const from = await resolveStationCode(opts.from);
  const to = await resolveStationCode(opts.to);
  const params = new URLSearchParams({
    "leftTicketDTO.train_date": opts.date,
    "leftTicketDTO.from_station": from.code,
    "leftTicketDTO.to_station": to.code,
    purpose_codes: "ADULT"
  });
  let data;
  try {
    const cookie = await getCookieHeader(false);
    data = await requestJson(`${API_BASE}/otn/leftTicket/query`, params, { Cookie: cookie });
  } catch {
    const cookie = await getCookieHeader(true);
    data = await requestJson(`${API_BASE}/otn/leftTicket/query`, params, { Cookie: cookie });
  }
  if (data.status === false) {
    throw new CliError("FETCH_ERROR", "12306 ticket query returned status=false", data.messages || "No extra message");
  }
  const result = asArray(data.data?.result);
  const map = data.data?.map ?? {};
  let rows = result.map((line) => {
    const a = line.split("|");
    return {
      train_code: a[3] ?? "",
      from: map[a[6] ?? ""] ?? a[6] ?? "",
      to: map[a[7] ?? ""] ?? a[7] ?? "",
      start_time: `${opts.date} ${a[8] ?? ""}`,
      arrive_time: `${calcArriveDate(opts.date.replaceAll("-", ""), a[8] ?? "", a[10] ?? "")} ${a[9] ?? ""}`,
      duration: a[10] ?? "",
      rw: normalizeSeat(a[23]),
      yz: normalizeSeat(a[29]),
      ze: normalizeSeat(a[30]),
      zy: normalizeSeat(a[31]),
      swz: normalizeSeat(a[32]),
      wz: normalizeSeat(a[26]),
      yw: normalizeSeat(a[28]),
      _dw_flag_text: a[46] ?? ""
    };
  });
  const type = (opts.train_type ?? "").trim().toUpperCase();
  if (type) rows = rows.filter((r) => r.train_code.toUpperCase().startsWith(type));
  const filtered = applyCommonFilters(
    rows,
    {
      earliestStartTime: opts.earliestStartTime,
      latestStartTime: opts.latestStartTime,
      sortFlag: opts.sortFlag,
      sortReverse: opts.sortReverse,
      limitedNum: opts.limit
    },
    (r) => r.train_code,
    (r) => r._dw_flag_text,
    opts.trainFilterFlags
  );
  return filtered.map(({ _dw_flag_text, ...rest }) => rest);
}
function transferType(item) {
  if (item.same_train === "Y") return "\u540C\u8F66\u6362\u4E58";
  return item.same_station === "0" ? "\u540C\u7AD9\u6362\u4E58" : "\u6362\u7AD9\u6362\u4E58";
}
function convertLishi(raw) {
  const m = raw.match(/(?:(\d+)小时)?(\d+)分钟/);
  if (!m) return raw;
  const h = String(Number(m[1] ?? 0)).padStart(2, "0");
  const mm = String(Number(m[2] ?? 0)).padStart(2, "0");
  return `${h}:${mm}`;
}
async function getLCQueryPath() {
  if (lcQueryPathCache) return lcQueryPathCache;
  const html = await requestText(LCQUERY_INIT_URL, { referer: LCQUERY_INIT_URL });
  const m = html.match(/var\s+lc_search_url\s*=\s*['"](.+?)['"]/);
  if (!m?.[1]) {
    throw new CliError("FETCH_ERROR", "Failed to locate lc_search_url on 12306 lcQuery page");
  }
  lcQueryPathCache = m[1];
  return lcQueryPathCache;
}
async function queryInterlineTickets(opts) {
  const from = await resolveStationCode(opts.from);
  const to = await resolveStationCode(opts.to);
  const middle = opts.middle ? await resolveStationCode(opts.middle) : null;
  const path = await getLCQueryPath();
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const rows = [];
  let resultIndex = 0;
  let canQuery = "Y";
  let lastResultIndex = -1;
  let guardPages = 0;
  while (rows.length < Math.max(1, opts.limit) && canQuery === "Y") {
    guardPages += 1;
    if (guardPages > 20) break;
    const params = new URLSearchParams({
      train_date: opts.date,
      from_station_telecode: from.code,
      to_station_telecode: to.code,
      middle_station: middle?.code ?? "",
      result_index: String(resultIndex),
      can_query: "Y",
      isShowWZ: opts.show_wz ? "Y" : "N",
      purpose_codes: "00",
      channel: "E"
    });
    let data;
    try {
      const cookie = await getCookieHeader(false);
      data = await requestJson(url, params, { Cookie: cookie });
    } catch {
      const cookie = await getCookieHeader(true);
      data = await requestJson(url, params, { Cookie: cookie });
    }
    if (typeof data.data === "string") {
      throw new CliError("FETCH_ERROR", `Interline query failed: ${data.errorMsg ?? data.data}`);
    }
    const list = asArray(data.data?.middleList);
    for (const item of list) {
      const ticket0 = item.fullList?.[0];
      rows.push({
        start_time: `${item.train_date} ${item.start_time}`,
        arrive_time: `${item.arrive_date} ${item.arrive_time}`,
        duration: convertLishi(item.all_lishi),
        route: `${item.from_station_name} -> ${item.middle_station_name} -> ${item.end_station_name}`,
        transfer: transferType(item),
        wait_time: item.wait_time,
        first_train: ticket0?.station_train_code ?? "",
        second_train: item.fullList?.[1]?.station_train_code ?? "",
        _dw_flag_text: ticket0?.dw_flag ?? ""
      });
      if (rows.length >= opts.limit) break;
    }
    canQuery = data.data?.can_query ?? "N";
    resultIndex = data.data?.result_index ?? resultIndex + 1;
    if (list.length === 0) break;
    if (resultIndex === lastResultIndex) break;
    lastResultIndex = resultIndex;
  }
  const filtered = applyCommonFilters(
    rows,
    {
      earliestStartTime: opts.earliestStartTime,
      latestStartTime: opts.latestStartTime,
      sortFlag: opts.sortFlag,
      sortReverse: opts.sortReverse,
      limitedNum: opts.limit
    },
    (r) => r.first_train,
    (r) => r._dw_flag_text,
    opts.trainFilterFlags
  );
  return filtered.map(({ _dw_flag_text, ...rest }) => rest);
}
async function queryTrainRouteStations(trainCode, departDate) {
  const keyword = trainCode.trim().toUpperCase();
  if (!keyword) throw new CliError("INVALID_ARG", "train_code is required");
  const searchParams = new URLSearchParams({
    keyword,
    date: departDate.replaceAll("-", "")
  });
  const search = await requestJson(`${SEARCH_API_BASE}/search/v1/train/search`, searchParams);
  const candidates = asArray(search.data);
  if (candidates.length === 0) {
    throw new CliError("FETCH_ERROR", `No train found for: ${keyword}`);
  }
  const selected = candidates.find((x) => (x.station_train_code ?? "").toUpperCase() === keyword) ?? candidates[0];
  const queryParams = new URLSearchParams({
    "leftTicketDTO.train_no": selected.train_no,
    "leftTicketDTO.train_date": departDate,
    rand_code: ""
  });
  let route;
  try {
    const cookie = await getCookieHeader(false);
    route = await requestJson(`${API_BASE}/otn/queryTrainInfo/query`, queryParams, { Cookie: cookie });
  } catch {
    const cookie = await getCookieHeader(true);
    route = await requestJson(`${API_BASE}/otn/queryTrainInfo/query`, queryParams, { Cookie: cookie });
  }
  const stations = asArray(route.data?.data);
  if (stations.length === 0) {
    throw new CliError("FETCH_ERROR", "No route stations found for this train/date");
  }
  return stations.map((s, index) => ({
    station_name: s.station_name,
    station_train_code: s.station_train_code,
    arrive_time: s.arrive_time,
    start_time: s.start_time,
    duration: s.running_time,
    arrive_day: s.arrive_day_str,
    train_class_name: index === 0 ? s.train_class_name : void 0,
    service_type: index === 0 ? s.service_type : void 0,
    end_station_name: index === 0 ? s.end_station_name : void 0
  }));
}
function ensureDateNotPast(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new CliError("INVALID_ARG", `Invalid date format: ${date}`, "Use YYYY-MM-DD");
  }
  const now = /* @__PURE__ */ new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = /* @__PURE__ */ new Date(date + "T00:00:00");
  if (Number.isNaN(target.getTime())) {
    throw new CliError("INVALID_ARG", `Invalid date: ${date}`);
  }
  if (target < today) {
    throw new CliError("INVALID_ARG", "The date cannot be earlier than today");
  }
}
function validateSortFlag(sortFlag) {
  const v = sortFlag.trim();
  if (!v) return;
  if (!["startTime", "arriveTime", "duration"].includes(v)) {
    throw new CliError("INVALID_ARG", `Invalid sort_flag: ${sortFlag}`, "Use startTime | arriveTime | duration");
  }
}
function enrichTicketDate(rows) {
  return rows.map((r) => ({
    ...r,
    start_date: r.start_time.slice(0, 10),
    arrive_date: r.arrive_time.slice(0, 10),
    start_time: r.start_time.slice(11),
    arrive_time: r.arrive_time.slice(11)
  }));
}
export {
  enrichTicketDate,
  ensureDateNotPast,
  getLCQueryPath,
  getStations,
  queryCityMainCodes,
  queryInterlineTickets,
  queryStationByTelecode,
  queryStationCodeRows,
  queryStationCodesByNames,
  queryStationsInCity,
  queryTickets,
  queryTrainRouteStations,
  resolveStationCode,
  validateSortFlag
};
