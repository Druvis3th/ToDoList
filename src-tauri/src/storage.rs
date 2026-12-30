use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::de::DeserializeOwned;
use serde::Serialize;

use crate::holidays::{default_cn_holidays, parse_and_validate_holidays};
use crate::models::{builtin_mascots, HolidayCalendar, MascotStore, Settings, TaskStore};

const MAX_MASCOT_IMAGE_BYTES: u64 = 15 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS: &[&str] = &["png", "gif", "webp"];

#[derive(Debug, Clone)]
pub struct Storage {
    root: PathBuf,
}

impl Storage {
    pub fn new(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&root).map_err(|e| format!("无法创建数据目录: {e}"))?;
        fs::create_dir_all(root.join("mascots"))
            .map_err(|e| format!("无法创建角色素材目录: {e}"))?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn path_for(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
        let mut tmp_name = target
            .file_name()
            .ok_or_else(|| "无效目标文件路径".to_string())?
            .to_os_string();
        tmp_name.push(".tmp");
        let tmp_path = target.with_file_name(tmp_name);

        fs::write(&tmp_path, bytes).map_err(|e| format!("写入临时文件失败: {e}"))?;
        if let Err(err) = fs::rename(&tmp_path, target) {
            // On Windows, fs::rename may fail if target exists on certain FS configurations
            if target.exists() {
                let _ = fs::remove_file(target);
                fs::rename(&tmp_path, target).map_err(|e| {
                    let _ = fs::remove_file(&tmp_path);
                    format!("原子替换文件失败 ({err}): {e}")
                })?;
            } else {
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("原子替换文件失败: {err}"));
            }
        }
        Ok(())
    }

    fn save_json<T: Serialize>(&self, filename: &str, data: &T) -> Result<(), String> {
        let bytes =
            serde_json::to_vec_pretty(data).map_err(|e| format!("序列化 {filename} 失败: {e}"))?;
        Self::write_atomic(&self.path_for(filename), &bytes)
    }

    fn backup_corrupt(path: &Path) {
        if path.exists() {
            let ts = Utc::now().timestamp_millis();
            let mut backup_name = path
                .file_name()
                .map(|n| n.to_os_string())
                .unwrap_or_default();
            backup_name.push(format!(".{ts}.corrupt.bak"));
            let _ = fs::rename(path, path.with_file_name(backup_name));
        }
    }

    fn load_json_or_recover<T: DeserializeOwned>(&self, filename: &str, default_fn: impl FnOnce() -> T) -> T {
        let path = self.path_for(filename);
        if !path.exists() {
            return default_fn();
        }
        match fs::read_to_string(&path) {
            Ok(raw) => match serde_json::from_str::<T>(&raw) {
                Ok(parsed) => parsed,
                Err(_) => {
                    Self::backup_corrupt(&path);
                    default_fn()
                }
            },
            Err(_) => {
                Self::backup_corrupt(&path);
                default_fn()
            }
        }
    }

    pub fn load_tasks(&self) -> TaskStore {
        self.load_json_or_recover("tasks.json", TaskStore::default)
    }

    pub fn save_tasks(&self, store: &TaskStore) -> Result<(), String> {
        self.save_json("tasks.json", store)
    }

    pub fn load_settings(&self) -> Settings {
        self.load_json_or_recover("settings.json", Settings::default)
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<(), String> {
        self.save_json("settings.json", settings)
    }

    pub fn load_mascots(&self) -> MascotStore {
        let mut store = self.load_json_or_recover("mascots.json", MascotStore::default);
        let defaults = builtin_mascots();
        for mut builtin in defaults {
            if let Some(existing) = store.mascots.iter_mut().find(|m| m.id == builtin.id) {
                // Keep user-edited name/lines, always enforce builtin metadata & source
                existing.builtin = true;
                existing.image_source = builtin.image_source;
            } else {
                builtin.builtin = true;
                store.mascots.insert(0, builtin);
            }
        }
        store
    }

    pub fn save_mascots(&self, store: &MascotStore) -> Result<(), String> {
        self.save_json("mascots.json", store)
    }

    pub fn load_holidays(&self) -> HolidayCalendar {
        let path = self.path_for("holidays_cn.json");
        if !path.exists() {
            return default_cn_holidays();
        }
        match fs::read_to_string(&path) {
            Ok(raw) => match parse_and_validate_holidays(&raw) {
                Ok(cal) => cal,
                Err(_) => {
                    Self::backup_corrupt(&path);
                    default_cn_holidays()
                }
            },
            Err(_) => {
                Self::backup_corrupt(&path);
                default_cn_holidays()
            }
        }
    }

    pub fn save_holidays_raw(&self, raw: &str) -> Result<HolidayCalendar, String> {
        let cal = parse_and_validate_holidays(raw)?;
        self.save_json("holidays_cn.json", &cal)?;
        Ok(cal)
    }

    pub fn import_mascot_image(
        &self,
        mascot_id: &str,
        source_path: &Path,
    ) -> Result<String, String> {
        if !source_path.exists() {
            return Err("所选图片文件不存在".to_string());
        }
        let ext = source_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .ok_or_else(|| "仅支持 PNG、GIF 或 WebP 图片文件".to_string())?;
        if !ALLOWED_IMAGE_EXTS.contains(&ext.as_str()) {
            return Err(format!("不支持的图片格式 .{ext}，仅支持 PNG、GIF、WebP"));
        }
        let meta = fs::metadata(source_path).map_err(|e| format!("无法读取图片信息: {e}"))?;
        if meta.len() == 0 {
            return Err("图片文件为空".to_string());
        }
        if meta.len() > MAX_MASCOT_IMAGE_BYTES {
            return Err("图片体积不能超过 15 MB".to_string());
        }
        let safe_id: String = mascot_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if safe_id.is_empty() {
            return Err("无效的角色 ID".to_string());
        }
        let dest = self.root.join("mascots").join(format!("{safe_id}.{ext}"));
        fs::copy(source_path, &dest).map_err(|e| format!("复制角色图片失败: {e}"))?;
        Ok(dest.to_string_lossy().to_string())
    }

    pub fn import_mascot_image_bytes(
        &self,
        mascot_id: &str,
        ext_raw: &str,
        bytes: &[u8],
    ) -> Result<String, String> {
        let ext = ext_raw.trim().trim_start_matches('.').to_ascii_lowercase();
        if !ALLOWED_IMAGE_EXTS.contains(&ext.as_str()) {
            return Err(format!("不支持的图片格式 .{ext}，仅支持 PNG、GIF、WebP"));
        }
        if bytes.is_empty() {
            return Err("图片文件为空".to_string());
        }
        if (bytes.len() as u64) > MAX_MASCOT_IMAGE_BYTES {
            return Err("图片体积不能超过 15 MB".to_string());
        }
        let safe_id: String = mascot_id
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if safe_id.is_empty() {
            return Err("无效的角色 ID".to_string());
        }
        let dest = self.root.join("mascots").join(format!("{safe_id}.{ext}"));
        Self::write_atomic(&dest, bytes)?;
        Ok(dest.to_string_lossy().to_string())
    }

    pub fn remove_mascot_image(&self, image_path: &str) {
        let p = Path::new(image_path);
        let mascots_dir = self.root.join("mascots");
        if p.starts_with(&mascots_dir) && p.exists() {
            let _ = fs::remove_file(p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{RepeatRule, Task};
    use uuid::Uuid;

    fn temp_storage() -> (PathBuf, Storage) {
        let dir = std::env::temp_dir().join(format!("desktodo_test_{}", Uuid::new_v4()));
        let storage = Storage::new(dir.clone()).expect("create temp storage");
        (dir, storage)
    }

    #[test]
    fn test_atomic_save_and_reload_tasks() {
        let (dir, storage) = temp_storage();
        let store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![Task {
                id: "t1".into(),
                title: "打下班卡".into(),
                pinned: true,
                reminder_time: Some("18:00".into()),
                reminder_date: None,
                repeat: RepeatRule::CnWorkday,
                completed: false,
                completed_date: None,
                snoozed_until: None,
                snooze_count: 0,
                created_at: 1798540800,
                schedule_updated_at: None,
            }],
        };
        storage.save_tasks(&store).expect("save tasks");
        let reloaded = storage.load_tasks();
        assert_eq!(reloaded, store);
        assert!(!dir.join("tasks.json.tmp").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_corrupt_json_backs_up_and_recovers_default() {
        let (dir, storage) = temp_storage();
        fs::write(dir.join("tasks.json"), "{broken json").unwrap();
        let reloaded = storage.load_tasks();
        assert!(reloaded.tasks.is_empty());
        let has_backup = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().ends_with(".corrupt.bak"));
        assert!(has_backup, "expected .corrupt.bak backup file");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_import_mascot_image_copies_allowed_ext_and_rejects_disallowed() {
        let (dir, storage) = temp_storage();
        let good_src = dir.join("sample.png");
        fs::write(&good_src, b"fake-png-bytes").unwrap();
        let imported = storage
            .import_mascot_image("custom1", &good_src)
            .expect("import png");
        assert!(Path::new(&imported).exists());
        assert!(imported.ends_with("custom1.png"));

        let bad_src = dir.join("bad.exe");
        fs::write(&bad_src, b"nope").unwrap();
        assert!(storage.import_mascot_image("custom2", &bad_src).is_err());

        storage.remove_mascot_image(&imported);
        assert!(!Path::new(&imported).exists());

        let imported_bytes = storage
            .import_mascot_image_bytes("custom_mobile", "webp", b"fake-webp-bytes")
            .expect("import bytes");
        assert!(Path::new(&imported_bytes).exists());
        assert!(imported_bytes.ends_with("custom_mobile.webp"));
        assert!(storage
            .import_mascot_image_bytes("custom_bad", "svg", b"<svg/>")
            .is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_load_mascots_always_ensures_builtin_mascots_exist() {
        let (dir, storage) = temp_storage();
        fs::write(dir.join("mascots.json"), r#"{"version":1,"mascots":[]}"#).unwrap();
        let loaded = storage.load_mascots();
        assert!(loaded.mascots.iter().any(|m| m.id == "dafeiyu" && m.builtin));
        assert!(loaded.mascots.iter().any(|m| m.id == "hajimi" && m.builtin));
        assert!(loaded.mascots.iter().any(|m| m.id == "xiaozhan" && m.builtin));
        let _ = fs::remove_dir_all(&dir);
    }
}
