use chrono::{Datelike, NaiveDate, Weekday};

use crate::models::{HolidayCalendar, RepeatRule};

const BUNDLED_HOLIDAYS_JSON: &str = include_str!("../resources/holidays_cn.json");

pub fn default_cn_holidays() -> HolidayCalendar {
    serde_json::from_str(BUNDLED_HOLIDAYS_JSON).expect("bundled holidays_cn.json must be valid")
}

pub fn parse_and_validate_holidays(raw: &str) -> Result<HolidayCalendar, String> {
    let cal: HolidayCalendar =
        serde_json::from_str(raw).map_err(|e| format!("节假日 JSON 格式无效: {e}"))?;
    for d in cal.off_days.iter().chain(cal.work_days.iter()) {
        NaiveDate::parse_from_str(d, "%Y-%m-%d")
            .map_err(|_| format!("日期格式必须为 YYYY-MM-DD，发现无效日期: {d}"))?;
    }
    Ok(cal)
}

pub fn is_cn_workday(date: NaiveDate, cal: &HolidayCalendar) -> bool {
    let key = date.format("%Y-%m-%d").to_string();
    if cal.work_days.iter().any(|d| d == &key) {
        return true;
    }
    if cal.off_days.iter().any(|d| d == &key) {
        return false;
    }
    !matches!(date.weekday(), Weekday::Sat | Weekday::Sun)
}

pub fn matches_repeat_on_date(repeat: &RepeatRule, date: NaiveDate, cal: &HolidayCalendar) -> bool {
    match repeat {
        RepeatRule::None => false,
        RepeatRule::Daily => true,
        RepeatRule::Weekly { days } => {
            let iso_day = date.weekday().number_from_monday() as u8;
            days.contains(&iso_day)
        }
        RepeatRule::CnWorkday => is_cn_workday(date, cal),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_cn_workday_respects_off_days_work_days_and_fallback() {
        let cal = HolidayCalendar {
            version: 1,
            label: "test".into(),
            off_days: vec!["2026-10-01".into()],
            work_days: vec!["2026-10-10".into()],
        };
        assert!(!is_cn_workday(
            NaiveDate::from_ymd_opt(2026, 10, 1).unwrap(),
            &cal
        ));
        assert!(is_cn_workday(
            NaiveDate::from_ymd_opt(2026, 10, 10).unwrap(),
            &cal
        ));
        assert!(is_cn_workday(
            NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(),
            &cal
        ));
        assert!(!is_cn_workday(
            NaiveDate::from_ymd_opt(2026, 12, 27).unwrap(),
            &cal
        ));
    }

    #[test]
    fn test_matches_repeat_weekly_and_daily() {
        let cal = default_cn_holidays();
        let tue = NaiveDate::from_ymd_opt(2026, 12, 29).unwrap();
        assert!(matches_repeat_on_date(&RepeatRule::Daily, tue, &cal));
        assert!(matches_repeat_on_date(
            &RepeatRule::Weekly { days: vec![2, 5] },
            tue,
            &cal
        ));
        assert!(!matches_repeat_on_date(
            &RepeatRule::Weekly { days: vec![1, 3] },
            tue,
            &cal
        ));
        assert!(!matches_repeat_on_date(&RepeatRule::None, tue, &cal));
    }

    #[test]
    fn test_parse_and_validate_holidays_rejects_bad_date_format() {
        let bad = r#"{"version":1,"label":"bad","off_days":["2026/10/01"],"work_days":[]}"#;
        assert!(parse_and_validate_holidays(bad).is_err());
    }

    #[test]
    fn test_bundled_default_holidays_is_valid() {
        let cal = default_cn_holidays();
        assert!(!cal.off_days.is_empty());
        assert!(!cal.work_days.is_empty());
        assert!(!is_cn_workday(
            NaiveDate::from_ymd_opt(2026, 10, 1).unwrap(),
            &cal
        ));
        assert!(is_cn_workday(
            NaiveDate::from_ymd_opt(2026, 10, 10).unwrap(),
            &cal
        ));
    }

    #[test]
    fn test_bundled_2027_holidays_and_makeup_workdays() {
        let cal = default_cn_holidays();
        // 2027 Spring Festival & Labor Day weekday holidays
        assert!(!is_cn_workday(
            NaiveDate::from_ymd_opt(2027, 2, 12).unwrap(),
            &cal
        ));
        assert!(!is_cn_workday(
            NaiveDate::from_ymd_opt(2027, 5, 4).unwrap(),
            &cal
        ));
        assert!(!is_cn_workday(
            NaiveDate::from_ymd_opt(2027, 5, 5).unwrap(),
            &cal
        ));
        // 2027 official weekend make-up workdays
        for (y, m, d) in [
            (2027, 1, 31),
            (2027, 2, 14),
            (2027, 5, 8),
            (2027, 9, 26),
            (2027, 10, 9),
        ] {
            assert!(
                is_cn_workday(NaiveDate::from_ymd_opt(y, m, d).unwrap(), &cal),
                "expected {y}-{m:02}-{d:02} to be a 2027 make-up workday"
            );
        }
    }
}
