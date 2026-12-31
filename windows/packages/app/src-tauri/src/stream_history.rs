//! The single streams that were played, kept encrypted: an address or a cookie is often a login.
//! Windows does it with the user's own account key, so another user or another PC cannot read the file.

use tauri::{AppHandle, Manager};

fn file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("stream_history.bin"))
}

#[cfg(windows)]
fn crypt(data: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: the input outlives the call; Windows allocates the output, which is copied and freed here.
    unsafe {
        if protect {
            CryptProtectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        } else {
            CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
        }
        .map_err(|e| e.to_string())?;
        let out = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(output.pbData as *mut _));
        Ok(out)
    }
}

#[cfg(not(windows))]
fn crypt(_data: &[u8], _protect: bool) -> Result<Vec<u8>, String> {
    Err("not available on this system".to_string())
}

#[tauri::command]
pub async fn stream_history_read(app: AppHandle) -> Result<Option<String>, String> {
    match std::fs::read(file(&app)?) {
        Ok(data) => String::from_utf8(crypt(&data, false)?).map(Some).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn stream_history_write(app: AppHandle, text: String) -> Result<(), String> {
    std::fs::write(file(&app)?, crypt(text.as_bytes(), true)?).map_err(|e| e.to_string())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn what_is_written_is_unreadable_and_comes_back() {
        let secret = "http://h/live/user/password/1.ts";
        let stored = crypt(secret.as_bytes(), true).unwrap();
        assert!(!String::from_utf8_lossy(&stored).contains("password"));
        assert_eq!(crypt(&stored, false).unwrap(), secret.as_bytes());
        assert!(crypt(b"not encrypted", false).is_err());
    }
}
