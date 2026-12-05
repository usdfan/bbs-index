use std::collections::{BTreeMap, HashMap, HashSet};
use serde_json::{json, Value};

#[cfg(target_arch = "wasm32")]
mod wasm_entry {
    wit_bindgen::generate!({ path: "wit", world: "runtime" });

    struct Module;

    impl exports::lightsns::module::guest::Guest for Module {
        fn handle(event: String, input: String) -> Result<String, String> {
            super::handle_event(&event, &input)
        }
    }

    export!(Module);

    pub fn raw_host_call(operation: &str, input: &str) -> Result<String, String> {
        lightsns::module::host::call(operation, input)
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn host_call(operation: &str, _input: &Value) -> Result<Value, String> {
    Err(format!("Host unavailable on native test target: {}", operation))
}

#[cfg(target_arch = "wasm32")]
fn host_call(operation: &str, input: &Value) -> Result<Value, String> {
    let raw = wasm_entry::raw_host_call(operation, &input.to_string())?;
    let env: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    if env["ok"].as_bool() == Some(true) {
        Ok(env.get("data").cloned().unwrap_or(Value::Null))
    } else {
        let code = env["code"].as_str().unwrap_or("INTERNAL");
        let msg = env["message"].as_str().unwrap_or("操作失败");
        Err(format!("{}: {}", code, msg))
    }
}

pub fn handle_event(event: &str, raw_input: &str) -> Result<String, String> {
    let input: Value = if raw_input.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(raw_input).map_err(|e| format!("入参 JSON 解析失败：{}", e))?
    };
    let out = dispatch(event, &input)?;
    serde_json::to_string(&out).map_err(|e| format!("出参 JSON 序列化失败：{}", e))
}

fn dispatch(event: &str, input: &Value) -> Result<Value, String> {
    match event {
        "hall" => action_hall(input),
        "install" | "update" | "enable" | "disable" | "uninstall" => Ok(Value::Null),
        other => Err(format!("模块事件不存在：{}", other)),
    }
}

// ============================================================================
// Settings & Parsing Helpers (matches LightSNS settings.md conventions)
// ============================================================================

const SETTING_KEYS: &[&str] = &[
    "usdfan_bbs_index_show_search",
    "usdfan_bbs_index_show_stats",
    "usdfan_bbs_index_show_mine",
    "usdfan_bbs_index_show_latest",
    "usdfan_bbs_index_show_mods",
    "usdfan_bbs_index_exclude_bbs",
    "usdfan_bbs_index_zones",
    "usdfan_bbs_index_show_ungrouped",
    "usdfan_bbs_index_ungrouped_name",
    "usdfan_bbs_index_ungrouped_desc",
    "usdfan_bbs_index_ungrouped_icon",
];

pub fn text_of(value: &Value, default: &str) -> String {
    match value.as_str().map(str::trim) {
        Some(text) if !text.is_empty() => text.to_owned(),
        _ => default.to_owned(),
    }
}

pub fn flag_of(value: &Value, default: bool) -> bool {
    match value {
        Value::Bool(flag) => *flag,
        Value::Number(number) => number.as_i64() != Some(0),
        Value::String(text) => {
            let t = text.trim();
            if t.is_empty() {
                default
            } else {
                matches!(t, "1" | "true" | "on" | "yes")
            }
        }
        _ => default,
    }
}

pub fn list_of(value: &Value) -> Vec<Value> {
    match value {
        Value::Array(items) => items.clone(),
        Value::String(text) => serde_json::from_str(text).unwrap_or_default(),
        _ => Vec::new(),
    }
}

pub fn id_list_of(value: &Value) -> Vec<u64> {
    let mut ids = Vec::new();
    match value {
        Value::String(text) => {
            for piece in text.split(|c: char| c == ',' || c == '，' || c.is_whitespace()) {
                if let Ok(id) = piece.trim().parse::<u64>() {
                    if id > 0 && !ids.contains(&id) {
                        ids.push(id);
                    }
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                let parsed = item
                    .as_u64()
                    .or_else(|| item.as_str().and_then(|s| s.trim().parse::<u64>().ok()));
                if let Some(id) = parsed {
                    if id > 0 && !ids.contains(&id) {
                        ids.push(id);
                    }
                }
            }
        }
        Value::Number(n) => {
            if let Some(id) = n.as_u64() {
                if id > 0 {
                    ids.push(id);
                }
            }
        }
        _ => {}
    }
    ids
}

fn val_u64(v: &Value) -> u64 {
    v.as_u64()
        .or_else(|| v.as_i64().and_then(|n| u64::try_from(n).ok()))
        .or_else(|| v.as_f64().and_then(|f| if f >= 0.0 { Some(f as u64) } else { None }))
        .or_else(|| {
            v.as_str().and_then(|s| {
                let t = s.trim();
                t.parse::<u64>()
                    .ok()
                    .or_else(|| t.split('.').next().and_then(|p| p.parse::<u64>().ok()))
            })
        })
        .unwrap_or(0)
}

fn val_i64(v: &Value) -> i64 {
    v.as_i64()
        .or_else(|| v.as_u64().and_then(|n| i64::try_from(n).ok()))
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))
        .unwrap_or(0)
}

// ============================================================================
// Pure Calendar & Timezone Helpers (UTC <-> Site Today Window)
// ============================================================================

fn parse_ymd(today: &str) -> Option<(i32, u32, u32)> {
    let parts: Vec<&str> = today.trim().split('-').collect();
    if parts.len() != 3 {
        return None;
    }
    let y: i32 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    let d: u32 = parts[2].parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((y, m, d))
}

/// Howard Hinnant's civil-to-days algorithm (exact days since 1970-01-01).
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = y as i64 - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = m as u64;
    let d = d as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe as i64 - 719468
}

/// Howard Hinnant's days-to-civil algorithm.
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    (y as i32, m as u32, d as u32)
}

pub fn format_utc_datetime(unix_secs: i64) -> String {
    let days = unix_secs.div_euclid(86400);
    let rem = unix_secs.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    let ss = rem % 60;
    format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", y, m, d, hh, mm, ss)
}

pub fn format_date_label(today: &str) -> String {
    if let Some((_y, m, d)) = parse_ymd(today) {
        format!("{}月{}日", m, d)
    } else {
        today.trim().to_string()
    }
}

/// Resolve site timezone offset (in seconds) at a given UTC unix timestamp from `site.info.zone`.
pub fn zone_offset_at(zone: &Value, utc_ts: i64) -> i64 {
    let mut offset = zone["offset"].as_i64().unwrap_or(28800);
    if let Some(transitions) = zone["transitions"].as_array() {
        for tr in transitions {
            if let Some(arr) = tr.as_array() {
                if arr.len() >= 2 {
                    let at = val_i64(&arr[0]);
                    let next_off = val_i64(&arr[1]);
                    if utc_ts >= at {
                        offset = next_off;
                    } else {
                        break;
                    }
                }
            }
        }
    }
    offset
}

/// Computes `[utc_start, utc_end)` datetime strings (UTC) covering the site's local `today`.
pub fn today_utc_bounds(today: &str, zone: &Value, now_unix: i64) -> (String, String) {
    if let Some((y, m, d)) = parse_ymd(today) {
        let day_zero = days_from_civil(y, m, d) * 86400;
        let approx_off = zone_offset_at(zone, now_unix);
        let start_guess = day_zero - approx_off;
        let exact_start_off = zone_offset_at(zone, start_guess);
        let utc_start = day_zero - exact_start_off;

        let next_day_zero = (days_from_civil(y, m, d) + 1) * 86400;
        let end_guess = next_day_zero - exact_start_off;
        let exact_end_off = zone_offset_at(zone, end_guess);
        let utc_end = next_day_zero - exact_end_off;

        return (format_utc_datetime(utc_start), format_utc_datetime(utc_end));
    }
    let fallback_start = now_unix - now_unix.rem_euclid(86400);
    (
        format_utc_datetime(fallback_start),
        format_utc_datetime(fallback_start + 86400),
    )
}

// ============================================================================
// Zone Grouping & Access Gate Builders
// ============================================================================

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZoneSpec {
    pub id: String,
    pub name: String,
    pub desc: String,
    pub icon: String,
    pub default_fold: bool,
    pub board_ids: Vec<u64>,
}

/// Builds one `#visibility-rule` object from a custom zone row (`power` + `verify_types`).
pub fn extract_visibility_rule(row: &Value) -> Value {
    let power = text_of(&row["power"], "all");
    let verify_types = id_list_of(&row["verify_types"]);
    if verify_types.is_empty() {
        json!({ "power": power })
    } else {
        json!({ "power": power, "verify_types": verify_types })
    }
}

/// Evaluates visibility for each custom zone via host `auth.visible` in a single batch call.
/// Falls back to fail-closed (only `"all"` / empty allowed) if `auth.visible` errors.
fn evaluate_zone_visibility(user_id: u64, raw_zones: &[Value]) -> Vec<bool> {
    if raw_zones.is_empty() {
        return Vec::new();
    }
    let rules: Vec<Value> = raw_zones.iter().map(extract_visibility_rule).collect();
    let needs_check = rules.iter().any(|r| {
        let p = r["power"].as_str().unwrap_or("all").trim();
        !p.is_empty() && p != "all"
    });
    if !needs_check {
        return vec![true; raw_zones.len()];
    }

    match host_call(
        "auth.visible",
        &json!({ "user_id": user_id, "rules": rules }),
    ) {
        Ok(Value::Array(flags)) => (0..raw_zones.len())
            .map(|i| flags.get(i).and_then(Value::as_bool).unwrap_or(false))
            .collect(),
        _ => rules
            .iter()
            .map(|r| {
                let p = r["power"].as_str().unwrap_or("all").trim();
                p.is_empty() || p == "all"
            })
            .collect(),
    }
}

pub fn build_zones(
    all_board_ids: &[u64],
    exclude_ids: &HashSet<u64>,
    raw_zones: &[Value],
    zone_visible: &[bool],
    show_ungrouped: bool,
    ungrouped_name: &str,
    ungrouped_desc: &str,
    ungrouped_icon: &str,
    bbs_label: &str,
) -> (Vec<ZoneSpec>, Vec<u64>) {
    let available: Vec<u64> = all_board_ids
        .iter()
        .copied()
        .filter(|id| *id > 0 && !exclude_ids.contains(id))
        .collect();
    let available_set: HashSet<u64> = available.iter().copied().collect();

    let mut zones: Vec<ZoneSpec> = Vec::new();
    // All boards explicitly placed into ANY configured custom zone (visible or hidden),
    // so boards in a restricted/hidden zone NEVER leak into the ungrouped fallback zone.
    let mut claimed_any: HashSet<u64> = HashSet::new();
    let mut visible_seen: HashSet<u64> = HashSet::new();
    let mut order: Vec<u64> = Vec::new();
    let mut has_configured_zones = false;

    for (idx, row) in raw_zones.iter().enumerate() {
        let mut board_ids = Vec::new();
        for bid in id_list_of(&row["boards"]) {
            if available_set.contains(&bid) && !board_ids.contains(&bid) {
                board_ids.push(bid);
            }
        }
        if board_ids.is_empty() {
            continue;
        }
        has_configured_zones = true;
        for bid in &board_ids {
            claimed_any.insert(*bid);
        }

        let is_visible = zone_visible.get(idx).copied().unwrap_or(true);
        if !is_visible {
            continue;
        }

        for bid in &board_ids {
            if visible_seen.insert(*bid) {
                order.push(*bid);
            }
        }

        let name = text_of(&row["name"], "");
        let desc = row["desc"].as_str().unwrap_or("").trim().to_string();
        let icon = text_of(&row["icon"], "ri-layout-grid-line");
        let default_fold = flag_of(&row["default_fold"], false);
        let zone_name = if name.is_empty() {
            format!("分区 {}", idx + 1)
        } else {
            name
        };
        zones.push(ZoneSpec {
            id: format!("z{}", idx),
            name: zone_name,
            desc,
            icon,
            default_fold,
            board_ids,
        });
    }

    let remaining: Vec<u64> = available
        .iter()
        .copied()
        .filter(|id| !claimed_any.contains(id))
        .collect();

    if !has_configured_zones {
        // Zero-config out-of-the-box mode: show all forums in a clean default zone.
        if !available.is_empty() {
            order = available.clone();
            zones.push(ZoneSpec {
                id: "z-all".to_string(),
                name: format!("全部{}", bbs_label),
                desc: String::new(),
                icon: "ri-discuss-line".to_string(),
                default_fold: false,
                board_ids: available,
            });
        }
    } else if show_ungrouped && !remaining.is_empty() {
        for bid in &remaining {
            if visible_seen.insert(*bid) {
                order.push(*bid);
            }
        }
        zones.push(ZoneSpec {
            id: "z-other".to_string(),
            name: if ungrouped_name.trim().is_empty() {
                format!("更多{}", bbs_label)
            } else {
                ungrouped_name.trim().to_string()
            },
            desc: ungrouped_desc.trim().to_string(),
            icon: if ungrouped_icon.trim().is_empty() {
                "ri-apps-2-line".to_string()
            } else {
                ungrouped_icon.trim().to_string()
            },
            default_fold: false,
            board_ids: remaining,
        });
    }

    (zones, order)
}

pub fn build_access_info(
    reason: &str,
    settings: Option<&Value>,
    currency_names: &HashMap<String, String>,
    balances: &HashMap<String, String>,
    is_login: bool,
) -> Value {
    let visit_raw = settings
        .and_then(|s| s["visit"].as_str())
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let has_pwd = settings
        .and_then(|s| s["visit_password"].as_str())
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);

    let pay_amount = settings
        .and_then(|s| s["visit_pay_amount"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let pay_currency = settings
        .and_then(|s| s["visit_pay_currency"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let (kind, icon, action, default_text, tip) =
        if visit_raw.contains("pass") || visit_raw.contains("pwd") || (has_pwd && reason.contains("密码")) {
            (
                "password",
                "ri-lock-2-line",
                "输入密码",
                "输入访问密码后进入".to_string(),
                "访问密码由论坛管理员提供".to_string(),
            )
        } else if visit_raw.contains("pay") || (!pay_amount.is_empty() && reason.contains("支付")) {
            let cur_name = currency_names
                .get(&pay_currency)
                .cloned()
                .unwrap_or_else(|| {
                    if pay_currency.is_empty() {
                        "积分".to_string()
                    } else {
                        pay_currency.clone()
                    }
                });
            let bal_tip = if is_login {
                if let Some(bal) = balances.get(&pay_currency) {
                    format!("一次支付长期有效，当前余额 {} {}", bal, cur_name)
                } else {
                    "一次支付长期有效".to_string()
                }
            } else {
                "登录后可查看余额并支付进入".to_string()
            };
            let def_txt = if !pay_amount.is_empty() {
                format!("支付 {} {}后访问", pay_amount, cur_name)
            } else {
                "付费后可访问".to_string()
            };
            (
                "pay",
                "ri-wallet-3-line",
                "支付并进入",
                def_txt,
                bal_tip,
            )
        } else if visit_raw.contains("vip") || visit_raw.contains("growth") || reason.contains("VIP") || reason.contains("会员") {
            (
                "vip",
                "ri-vip-crown-2-line",
                "前往查看",
                "VIP 会员可访问".to_string(),
                "满足会员等级或成长值条件后即可进入".to_string(),
            )
        } else if visit_raw.contains("verify") || visit_raw.contains("realname") || reason.contains("认证") || reason.contains("实名") {
            (
                "verify",
                "ri-shield-check-line",
                "前往查看",
                "认证用户可访问".to_string(),
                "完成对应认证后即可进入".to_string(),
            )
        } else if visit_raw == "login" || reason.contains("登录") {
            (
                "login",
                "ri-user-line",
                "立即登录",
                "登录后可访问".to_string(),
                "登录账号后即可浏览与发布".to_string(),
            )
        } else {
            (
                "other",
                "ri-lock-2-line",
                "前往查看",
                "需满足访问条件".to_string(),
                "满足论坛访问条件后即可进入".to_string(),
            )
        };

    let text = if !reason.trim().is_empty() {
        reason.trim().to_string()
    } else {
        default_text
    };

    json!({
        "kind": kind,
        "icon": icon,
        "text": text,
        "action": action,
        "tip": tip,
        "pay_amount": if kind == "pay" { Value::String(pay_amount) } else { Value::Null },
        "pay_currency": if kind == "pay" { Value::String(pay_currency) } else { Value::Null },
    })
}

// ============================================================================
// Main Action: "hall"
// ============================================================================

fn action_hall(input: &Value) -> Result<Value, String> {
    let user_id = val_u64(&input["user_id"]);
    let is_login = user_id > 0;

    // 1. Site info
    let site = host_call("site.info", &json!({}))?;
    let site_name = text_of(&site["name"], "");
    let bbs_label = text_of(site.pointer("/names/bbs").unwrap_or(&Value::Null), "论坛");
    let now_unix = val_i64(&site["now_unix"]);
    let today = text_of(&site["today"], "");
    let date_text = format_date_label(&today);
    let zone_info = site.get("zone").cloned().unwrap_or(Value::Null);

    // 2. Module settings (batch fetch in 1 host call)
    let settings = host_call("options.module.get", &json!({ "keys": SETTING_KEYS }))
        .unwrap_or_else(|_| json!({}));

    let show_search = flag_of(&settings["usdfan_bbs_index_show_search"], true);
    let show_stats = flag_of(&settings["usdfan_bbs_index_show_stats"], true);
    let show_mine = flag_of(&settings["usdfan_bbs_index_show_mine"], true);
    let show_latest = flag_of(&settings["usdfan_bbs_index_show_latest"], true);
    let show_mods = flag_of(&settings["usdfan_bbs_index_show_mods"], true);
    let show_ungrouped = flag_of(&settings["usdfan_bbs_index_show_ungrouped"], true);
    let ungrouped_name = text_of(
        &settings["usdfan_bbs_index_ungrouped_name"],
        &format!("更多{}", bbs_label),
    );
    let ungrouped_desc = settings["usdfan_bbs_index_ungrouped_desc"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_string();
    let ungrouped_icon = text_of(&settings["usdfan_bbs_index_ungrouped_icon"], "ri-apps-2-line");
    let exclude_ids: HashSet<u64> = id_list_of(&settings["usdfan_bbs_index_exclude_bbs"])
        .into_iter()
        .collect();
    let raw_zones = list_of(&settings["usdfan_bbs_index_zones"]);

    // 3. All boards
    let all_bbs_raw = host_call("bbs.list", &json!({ "limit": 200 }))?;
    let mut bbs_map: HashMap<u64, Value> = HashMap::new();
    let mut all_board_ids: Vec<u64> = Vec::new();
    if let Some(arr) = all_bbs_raw.as_array() {
        for b in arr {
            let bid = val_u64(&b["bbs_id"]);
            if bid > 0 && !bbs_map.contains_key(&bid) {
                all_board_ids.push(bid);
                bbs_map.insert(bid, b.clone());
            }
        }
    }

    let zone_visible = evaluate_zone_visibility(user_id, &raw_zones);
    let (zones, visible_order) = build_zones(
        &all_board_ids,
        &exclude_ids,
        &raw_zones,
        &zone_visible,
        show_ungrouped,
        &ungrouped_name,
        &ungrouped_desc,
        &ungrouped_icon,
        &bbs_label,
    );
    let visible_set: HashSet<u64> = visible_order.iter().copied().collect();

    // 4. Followed boards (if logged in)
    let mut followed_ids: Vec<u64> = Vec::new();
    let mut followed_set: HashSet<u64> = HashSet::new();
    let mut followed_total: u64 = 0;
    if is_login {
        if let Ok(followed_raw) = host_call(
            "bbs.list",
            &json!({ "user_id": user_id, "limit": 200 }),
        ) {
            if let Some(arr) = followed_raw.as_array() {
                for b in arr {
                    let bid = val_u64(&b["bbs_id"]);
                    if visible_set.contains(&bid) && followed_set.insert(bid) {
                        followed_ids.push(bid);
                    }
                }
            }
        }
        followed_total = host_call("bbs.followed.count", &json!({ "user_id": user_id }))
            .ok()
            .map(|v| val_u64(&v["total"]))
            .unwrap_or(followed_ids.len() as u64);
        // If exclude_ids hid some followed boards, keep display count consistent with visible ones when total <= 200
        if followed_total <= 200 && !exclude_ids.is_empty() {
            followed_total = followed_ids.len() as u64;
        }
    }

    // 5. Batch access states
    let mut access_map: HashMap<u64, (bool, String)> = HashMap::new();
    if !visible_order.is_empty() {
        if let Ok(states) = host_call(
            "bbs.access.states",
            &json!({ "bbs_ids": visible_order, "user_id": user_id }),
        ) {
            if let Some(arr) = states.as_array() {
                for st in arr {
                    let bid = val_u64(&st["bbs_id"]);
                    let allowed = st["allowed"].as_bool().unwrap_or(true);
                    let reason = st["reason"].as_str().unwrap_or("").trim().to_string();
                    access_map.insert(bid, (allowed, reason));
                }
            }
        }
    }

    // Fetch bbs.get ONLY for restricted boards (to build rich gate UI without leaking passwords)
    let restricted_ids: Vec<u64> = visible_order
        .iter()
        .copied()
        .filter(|id| access_map.get(id).map(|(ok, _)| !*ok).unwrap_or(false))
        .collect();
    let mut restricted_settings: HashMap<u64, Value> = HashMap::new();
    let mut pay_currencies_needed: HashSet<String> = HashSet::new();
    for bid in &restricted_ids {
        if let Ok(detail) = host_call("bbs.get", &json!({ "bbs_id": bid })) {
            if let Some(st) = detail.get("settings") {
                if let Some(cur) = st["visit_pay_currency"].as_str() {
                    let c = cur.trim();
                    if !c.is_empty() {
                        pay_currencies_needed.insert(c.to_string());
                    }
                }
                restricted_settings.insert(*bid, st.clone());
            }
        }
    }

    let mut currency_names: HashMap<String, String> = HashMap::new();
    let mut balances: HashMap<String, String> = HashMap::new();
    if !pay_currencies_needed.is_empty() {
        if let Ok(currencies) = host_call("currency.list", &json!({})) {
            if let Some(arr) = currencies.as_array() {
                for c in arr {
                    if let (Some(k), Some(n)) = (c["key"].as_str(), c["name"].as_str()) {
                        currency_names.insert(k.to_string(), n.to_string());
                    }
                }
            }
        }
        if is_login {
            for cur in &pay_currencies_needed {
                if let Ok(bal) = host_call(
                    "currency.balance",
                    &json!({ "user_id": user_id, "currency": cur }),
                ) {
                    if let Some(s) = bal.as_str() {
                        balances.insert(cur.clone(), s.to_string());
                    }
                }
            }
        }
    }

    // 6. Batch moderators
    let mut mods_map: HashMap<u64, Vec<u64>> = HashMap::new();
    let mut needed_uids: Vec<u64> = Vec::new();
    let mut uid_seen: HashSet<u64> = HashSet::new();
    if show_mods && !visible_order.is_empty() {
        if let Ok(mods_raw) = host_call(
            "bbs.moderator.list",
            &json!({ "bbs_ids": visible_order }),
        ) {
            if let Some(arr) = mods_raw.as_array() {
                for row in arr {
                    let bid = val_u64(&row["bbs_id"]);
                    let mut uids = Vec::new();
                    for key in ["senior", "junior"] {
                        if let Some(list) = row[key].as_array() {
                            for u in list {
                                let uid = val_u64(u);
                                if uid > 0 && !uids.contains(&uid) {
                                    uids.push(uid);
                                    if uid_seen.insert(uid) {
                                        needed_uids.push(uid);
                                    }
                                }
                            }
                        }
                    }
                    mods_map.insert(bid, uids);
                }
            }
        }
    }

    // 7. Batch latest post per open board (never leak posts of restricted boards!)
    let open_ids: Vec<u64> = visible_order
        .iter()
        .copied()
        .filter(|id| access_map.get(id).map(|(ok, _)| *ok).unwrap_or(true))
        .collect();
    let mut latest_map: HashMap<u64, Value> = HashMap::new();
    if !open_ids.is_empty() {
        for chunk in open_ids.chunks(50) {
            let mut req = json!({
                "bbs_ids": chunk,
                "per_bbs": 1,
                "order": "post_date",
                "direction": "desc",
                "status": "publish"
            });
            if is_login {
                req["viewer_id"] = json!(user_id);
            }
            if let Ok(res) = host_call("post.list", &req) {
                if let Some(items) = res["items"].as_array() {
                    for post in items {
                        let bid = val_u64(&post["bbs_id"]);
                        if bid > 0 && !latest_map.contains_key(&bid) {
                            let author_id = val_u64(&post["author_id"]);
                            if author_id > 0 && uid_seen.insert(author_id) {
                                needed_uids.push(author_id);
                            }
                            latest_map.insert(bid, post.clone());
                        }
                    }
                }
            }
        }
    }

    // 8. Batch users (moderators + latest post authors)
    let mut user_map: HashMap<u64, Value> = HashMap::new();
    for chunk in needed_uids.chunks(100) {
        if let Ok(users) = host_call("user.list", &json!({ "user_ids": chunk })) {
            if let Some(arr) = users.as_array() {
                for u in arr {
                    let uid = val_u64(&u["user_id"]);
                    if uid > 0 {
                        user_map.insert(
                            uid,
                            json!({
                                "id": uid,
                                "name": u["nickname"].as_str().unwrap_or(""),
                                "avatar": u["avatar_url"].as_str().unwrap_or(""),
                                "path": u["profile_path"].as_str().unwrap_or(""),
                            }),
                        );
                    }
                }
            }
        }
    }

    // 9. Real published post count & today's new post count per board in 1 SQL query
    // (Using real published counts avoids stale/zero cached bbs.post_count on migrated sites)
    let mut post_count_map: HashMap<u64, u64> = HashMap::new();
    let mut today_map: HashMap<u64, u64> = HashMap::new();
    let mut post_counts_queried = false;
    if !visible_order.is_empty() {
        if let Ok(prefix_val) = host_call("db.prefix", &json!({})) {
            let prefix = prefix_val.as_str().unwrap_or("");
            if prefix.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                let (utc_start, utc_end) = today_utc_bounds(&today, &zone_info, now_unix);
                let sql = format!(
                    "SELECT bbs_id, COUNT(*) AS total_cnt, SUM(CASE WHEN post_date >= ? AND post_date < ? THEN 1 ELSE 0 END) AS today_cnt FROM {}posts WHERE post_status = 'publish' AND bbs_id > 0 GROUP BY bbs_id",
                    prefix
                );
                if let Ok(rows) = host_call(
                    "db.query",
                    &json!({ "sql": sql, "params": [utc_start, utc_end] }),
                ) {
                    if let Some(arr) = rows.as_array() {
                        post_counts_queried = true;
                        for row in arr {
                            let bid = val_u64(&row["bbs_id"]);
                            if bid > 0 {
                                post_count_map.insert(bid, val_u64(&row["total_cnt"]));
                                today_map.insert(bid, val_u64(&row["today_cnt"]));
                            }
                        }
                    }
                }
            }
        }
    }

    // 10. Assemble final response payload
    let mut boards_out = serde_json::Map::new();
    let mut total_posts: u64 = 0;
    let mut total_today: u64 = 0;

    for bid in &visible_order {
        let Some(b) = bbs_map.get(bid) else {
            continue;
        };
        let post_count = if post_counts_queried {
            *post_count_map.get(bid).unwrap_or(&0)
        } else {
            val_u64(&b["post_count"])
        };
        let follower_count = val_u64(&b["follower_count"]);
        let today_count = *today_map.get(bid).unwrap_or(&0);
        total_posts += post_count;
        total_today += today_count;

        let (allowed, reason) = access_map
            .get(bid)
            .cloned()
            .unwrap_or((true, String::new()));

        let access = if allowed {
            Value::Null
        } else {
            build_access_info(
                &reason,
                restricted_settings.get(bid),
                &currency_names,
                &balances,
                is_login,
            )
        };

        let mods: Vec<Value> = mods_map
            .get(bid)
            .into_iter()
            .flatten()
            .filter_map(|uid| user_map.get(uid).cloned())
            .collect();

        let latest = if allowed {
            latest_map.get(bid).map(|p| {
                let author_id = val_u64(&p["author_id"]);
                let author = user_map.get(&author_id).cloned().unwrap_or_else(|| {
                    json!({
                        "id": author_id,
                        "name": "匿名用户",
                        "avatar": "",
                        "path": ""
                    })
                });
                let label_html = text_of(
                    &p["label_display"],
                    p["title_display"].as_str().unwrap_or(""),
                );
                let label_text = text_of(
                    &p["label_text"],
                    p["title_text"].as_str().unwrap_or(""),
                );
                json!({
                    "id": val_u64(&p["post_id"]),
                    "kind": p["kind"].as_str().unwrap_or("words"),
                    "path": p["path"].as_str().unwrap_or(""),
                    "label_html": label_html,
                    "label_text": label_text,
                    "published_at": val_i64(&p["published_at"]),
                    "author": author,
                })
            })
        } else {
            None
        };

        boards_out.insert(
            bid.to_string(),
            json!({
                "id": bid,
                "name": b["name"].as_str().unwrap_or(""),
                "desc": b["description"].as_str().unwrap_or(""),
                "avatar": b["avatar_url"].as_str().unwrap_or(""),
                "bg": b["background_url"].as_str().unwrap_or(""),
                "path": b["path"].as_str().unwrap_or(""),
                "posts": post_count,
                "follows": follower_count,
                "today": today_count,
                "followed": followed_set.contains(bid),
                "mods": mods,
                "latest": latest,
                "access": access,
            }),
        );
    }

    let zones_out: Vec<Value> = zones
        .into_iter()
        .map(|z| {
            json!({
                "id": z.id,
                "name": z.name,
                "desc": z.desc,
                "icon": z.icon,
                "default_fold": z.default_fold,
                "board_ids": z.board_ids,
            })
        })
        .collect();

    // Keep stable map ordering not required for JSON object, use BTreeMap only if needed.
    let _ = BTreeMap::<u64, u64>::new();

    Ok(json!({
        "site": {
            "name": site_name,
            "bbs_label": bbs_label,
            "now_unix": now_unix,
            "today": today,
            "date_text": date_text,
        },
        "viewer": {
            "is_login": is_login,
            "user_id": user_id,
        },
        "config": {
            "show_search": show_search,
            "show_stats": show_stats,
            "show_mine": show_mine,
            "show_latest": show_latest,
            "show_mods": show_mods,
        },
        "total": {
            "boards": visible_order.len(),
            "posts": total_posts,
            "today": total_today,
        },
        "followed_ids": followed_ids,
        "followed_total": followed_total,
        "zones": zones_out,
        "order": visible_order,
        "boards": Value::Object(boards_out),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_lifecycle_events_accepted() {
        for ev in ["install", "update", "enable", "disable", "uninstall"] {
            let res = handle_event(ev, r#"{"user_id":0,"is_admin":false,"client_ip":""}"#);
            assert_eq!(res.unwrap(), "null");
        }
        assert!(handle_event("unknown_action", "{}").is_err());
    }

    #[test]
    fn test_id_list_parsing() {
        assert_eq!(
            id_list_of(&json!("1, 3，5\n3 0 abc 12")),
            vec![1, 3, 5, 12]
        );
        assert_eq!(id_list_of(&json!([5, "10", 5, 0])), vec![5, 10]);
        assert_eq!(id_list_of(&Value::Null), Vec::<u64>::new());
    }

    #[test]
    fn test_flag_and_text_helpers() {
        assert!(flag_of(&Value::Null, true));
        assert!(!flag_of(&Value::Null, false));
        assert!(!flag_of(&json!(false), true));
        assert!(!flag_of(&json!("0"), true));
        assert!(flag_of(&json!("1"), false));
        assert_eq!(text_of(&json!("  hello  "), "def"), "hello");
        assert_eq!(text_of(&json!("   "), "def"), "def");
    }

    #[test]
    fn test_today_utc_bounds_shanghai() {
        let zone = json!({ "since": 0, "offset": 28800, "transitions": [] });
        let (start, end) = today_utc_bounds("2026-12-05", &zone, 1796440000);
        assert_eq!(start, "2026-12-04 16:00:00");
        assert_eq!(end, "2026-12-05 16:00:00");
        assert_eq!(format_date_label("2026-12-05"), "12月5日");
    }

    #[test]
    fn test_today_utc_bounds_leap_year_and_dst() {
        // UTC-5 transitioning to UTC-4 at 2024-03-10 07:00:00 UTC (2024-03-10 02:00 EST)
        let trans_ts = days_from_civil(2024, 3, 10) * 86400 + 7 * 3600;
        let zone = json!({
            "since": 0,
            "offset": -18000,
            "transitions": [[trans_ts, -14400]]
        });
        let (start, end) = today_utc_bounds("2024-03-10", &zone, trans_ts + 3600);
        assert_eq!(start, "2024-03-10 05:00:00");
        assert_eq!(end, "2024-03-11 04:00:00");

        let utc = json!({ "since": 0, "offset": 0, "transitions": [] });
        let (l_start, l_end) = today_utc_bounds("2024-02-29", &utc, 1709200000);
        assert_eq!(l_start, "2024-02-29 00:00:00");
        assert_eq!(l_end, "2024-03-01 00:00:00");
    }

    #[test]
    fn test_build_zones_default_and_custom() {
        let all = vec![1, 3, 5, 13, 19];
        let exclude = HashSet::from([19]);

        // No custom zones -> single default zone with all non-excluded boards
        let (zones, order) = build_zones(&all, &exclude, &[], &[], true, "更多论坛", "", "", "论坛");
        assert_eq!(zones.len(), 1);
        assert_eq!(zones[0].name, "全部论坛");
        assert_eq!(zones[0].board_ids, vec![1, 3, 5, 13]);
        assert_eq!(order, vec![1, 3, 5, 13]);

        // Custom zones + ungrouped fallback
        let custom = vec![
            json!({ "name": "站务", "desc": "公告", "icon": "ri-government-line", "boards": "1, 19, 3", "default_fold": false }),
        ];
        let (zones2, order2) = build_zones(&all, &exclude, &custom, &[true], true, "更多论坛", "其他", "ri-apps-2-line", "论坛");
        assert_eq!(zones2.len(), 2);
        assert_eq!(zones2[0].board_ids, vec![1, 3]);
        assert_eq!(zones2[1].name, "更多论坛");
        assert_eq!(zones2[1].board_ids, vec![5, 13]);
        assert_eq!(order2, vec![1, 3, 5, 13]);
    }

    #[test]
    fn test_build_zones_visibility_does_not_leak_to_ungrouped() {
        let all = vec![1, 3, 5, 13, 102];
        let exclude = HashSet::new();
        let custom = vec![
            json!({ "name": "公开区", "boards": "1, 3", "power": "all" }),
            json!({ "name": "VIP 专区", "boards": "102, 5", "power": "vip" }),
        ];
        // Non-VIP user: zone 0 visible, zone 1 hidden. Board 13 is truly ungrouped.
        let (zones, order) = build_zones(
            &all,
            &exclude,
            &custom,
            &[true, false],
            true,
            "更多论坛",
            "",
            "",
            "论坛",
        );
        assert_eq!(zones.len(), 2);
        assert_eq!(zones[0].name, "公开区");
        assert_eq!(zones[0].board_ids, vec![1, 3]);
        assert_eq!(zones[1].name, "更多论坛");
        // Hidden VIP boards (102, 5) MUST NOT leak into ungrouped!
        assert_eq!(zones[1].board_ids, vec![13]);
        assert_eq!(order, vec![1, 3, 13]);

        // When ALL configured zones are hidden from viewer and show_ungrouped=false,
        // MUST NOT fall back to "全部论坛".
        let (zones_none, order_none) = build_zones(
            &all,
            &exclude,
            &custom,
            &[false, false],
            false,
            "更多论坛",
            "",
            "",
            "论坛",
        );
        assert!(zones_none.is_empty());
        assert!(order_none.is_empty());

        // Board placed in both a hidden zone and a visible zone stays visible in the visible zone.
        let overlap = vec![
            json!({ "name": "隐藏区", "boards": "1, 102", "power": "vip" }),
            json!({ "name": "公开区", "boards": "1, 3", "power": "all" }),
        ];
        let (zones_ov, order_ov) = build_zones(
            &all,
            &exclude,
            &overlap,
            &[false, true],
            false,
            "更多论坛",
            "",
            "",
            "论坛",
        );
        assert_eq!(zones_ov.len(), 1);
        assert_eq!(zones_ov[0].board_ids, vec![1, 3]);
        assert_eq!(order_ov, vec![1, 3]);
    }

    #[test]
    fn test_extract_visibility_rule() {
        assert_eq!(
            extract_visibility_rule(&json!({})),
            json!({ "power": "all" })
        );
        assert_eq!(
            extract_visibility_rule(&json!({ "power": "vip" })),
            json!({ "power": "vip" })
        );
        assert_eq!(
            extract_visibility_rule(&json!({ "power": "verify", "verify_types": ["2", "5"] })),
            json!({ "power": "verify", "verify_types": [2, 5] })
        );
        assert_eq!(
            extract_visibility_rule(&json!({ "power": "verify", "verify_types": "3, 7" })),
            json!({ "power": "verify", "verify_types": [3, 7] })
        );
    }

    #[test]
    fn test_access_info_never_leaks_password() {
        let st = json!({
            "visit": "password",
            "visit_password": "super-secret-password"
        });
        let info = build_access_info("请输入访问密码", Some(&st), &HashMap::new(), &HashMap::new(), true);
        let serialized = info.to_string();
        assert!(!serialized.contains("super-secret-password"));
        assert_eq!(info["kind"], "password");
        assert_eq!(info["action"], "输入密码");
    }

    #[test]
    fn test_access_info_pay_with_balance() {
        let st = json!({
            "visit": "pay",
            "visit_pay_amount": "50",
            "visit_pay_currency": "credit"
        });
        let names = HashMap::from([("credit".to_string(), "硬币".to_string())]);
        let bals = HashMap::from([("credit".to_string(), "1260".to_string())]);
        let info = build_access_info("", Some(&st), &names, &bals, true);
        assert_eq!(info["kind"], "pay");
        assert_eq!(info["text"], "支付 50 硬币后访问");
        assert!(info["tip"].as_str().unwrap().contains("1260 硬币"));
    }

    #[test]
    fn test_val_u64_handles_mysql_sum_decimal_strings() {
        assert_eq!(val_u64(&json!(42)), 42);
        assert_eq!(val_u64(&json!("262")), 262);
        assert_eq!(val_u64(&json!("15.0")), 15);
        assert_eq!(val_u64(&json!(0.0)), 0);
        assert_eq!(val_u64(&Value::Null), 0);
    }
}
