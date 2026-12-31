//! The single streams that were played, kept encrypted: an address or a cookie is often a login.
//! Another user or another computer cannot read the file: Windows does it with the user's own account key, a Mac with a
//! key made from this Mac and this user. Not the Mac's keychain: the app has no Apple developer signature, so macOS
//! would ask for the user's password again after every update.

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

#[cfg(target_os = "macos")]
fn crypt(data: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    use ring::{aead, digest, rand::{SecureRandom, SystemRandom}};

    let failed = |_: ring::error::Unspecified| "the stream history could not be encrypted or read".to_string();
    let mut mac = [0u8; 16];
    let wait = libc::timespec { tv_sec: 5, tv_nsec: 0 };
    // SAFETY: `mac` has the 16 bytes the call writes; getuid cannot fail.
    let user = unsafe {
        if libc::gethostuuid(mac.as_mut_ptr(), &wait) != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        libc::getuid()
    };
    let secret = [b"solapuristreams stream history".as_slice(), &mac, &user.to_le_bytes()].concat();
    let key = aead::UnboundKey::new(&aead::AES_256_GCM, digest::digest(&digest::SHA256, &secret).as_ref()).map_err(failed)?;
    let key = aead::LessSafeKey::new(key);

    // The file: 12 random bytes, then the encrypted text with its check.
    if protect {
        let mut nonce = [0u8; aead::NONCE_LEN];
        SystemRandom::new().fill(&mut nonce).map_err(failed)?;
        let mut text = data.to_vec();
        key.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::empty(), &mut text).map_err(failed)?;
        Ok([nonce.as_slice(), &text].concat())
    } else {
        let (nonce, text) = data.split_at_checked(aead::NONCE_LEN).ok_or("the stream history is damaged")?;
        let nonce = aead::Nonce::try_assume_unique_for_key(nonce).map_err(failed)?;
        let mut text = text.to_vec();
        Ok(key.open_in_place(nonce, aead::Aad::empty(), &mut text).map_err(failed)?.to_vec())
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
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

#[cfg(all(test, any(windows, target_os = "macos")))]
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
