#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};
use sysinfo::Disks;
#[cfg(target_os = "windows")]
use std::os::windows::fs::MetadataExt;
use tauri::WebviewWindow;
use walkdir::WalkDir;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

#[derive(Serialize, Clone)]
struct FileEntry {
    name: String,
    path: String,
    is_dir: bool,
    is_file: bool,
    extension: String,
    size: u64,
    modified: u64,
    hidden: bool,
    readonly: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DriveInfo {
    name: String,
    path: String,
    total_space: u64,
    available_space: u64,
    file_system: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HomeLocations {
    home: String,
    desktop: String,
    downloads: String,
    documents: String,
    pictures: String,
    videos: String,
    music: String,
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().to_string()
}

fn system_time_seconds(time: std::io::Result<SystemTime>) -> u64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn make_entry(path: &Path, show_hidden: bool) -> Option<FileEntry> {
    let name = path.file_name()?.to_string_lossy().to_string();
    let metadata = fs::metadata(path).ok()?;
    #[cfg(target_os = "windows")]
    let hidden = name.starts_with('.') || (metadata.file_attributes() & 0x2) != 0;
    #[cfg(not(target_os = "windows"))]
    let hidden = name.starts_with('.');
    if hidden && !show_hidden {
        return None;
    }
    let is_dir = metadata.is_dir();
    let extension = path
        .extension()
        .map(|v| v.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    Some(FileEntry {
        name,
        path: path_string(path),
        is_dir,
        is_file: metadata.is_file(),
        extension,
        size: if is_dir { 0 } else { metadata.len() },
        modified: system_time_seconds(metadata.modified()),
        hidden,
        readonly: metadata.permissions().readonly(),
    })
}

#[tauri::command]
fn get_start_path() -> Option<String> {
    std::env::args_os().skip(1).find_map(|arg| {
        let candidate = PathBuf::from(arg);
        if candidate.exists() && (candidate.is_dir() || candidate.is_file()) {
            Some(path_string(&candidate))
        } else {
            None
        }
    })
}

#[tauri::command]
fn get_home_locations() -> Result<HomeLocations, String> {
    let home = dirs::home_dir().ok_or("Não foi possível localizar a pasta do usuário")?;
    let get = |p: Option<PathBuf>, fallback: &str| {
        p.unwrap_or_else(|| home.join(fallback)).to_string_lossy().to_string()
    };
    Ok(HomeLocations {
        home: path_string(&home),
        desktop: get(dirs::desktop_dir(), "Desktop"),
        downloads: get(dirs::download_dir(), "Downloads"),
        documents: get(dirs::document_dir(), "Documents"),
        pictures: get(dirs::picture_dir(), "Pictures"),
        videos: get(dirs::video_dir(), "Videos"),
        music: get(dirs::audio_dir(), "Music"),
    })
}

#[tauri::command]
fn get_drives() -> Vec<DriveInfo> {
    let disks = Disks::new_with_refreshed_list();
    disks
        .list()
        .iter()
        .map(|disk| DriveInfo {
            name: disk.name().to_string_lossy().to_string(),
            path: disk.mount_point().to_string_lossy().to_string(),
            total_space: disk.total_space(),
            available_space: disk.available_space(),
            file_system: disk.file_system().to_string_lossy().to_string(),
        })
        .collect()
}

fn list_directory_blocking(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    let directory = PathBuf::from(&path);
    if !directory.exists() {
        return Err(format!("O caminho não existe: {path}"));
    }
    if !directory.is_dir() {
        return Err("O caminho informado não é uma pasta".into());
    }
    let mut entries = Vec::new();
    for result in fs::read_dir(&directory).map_err(|e| format!("Não foi possível ler a pasta: {e}"))? {
        let entry = result.map_err(|e| e.to_string())?;
        if let Some(item) = make_entry(&entry.path(), show_hidden) {
            entries.push(item);
        }
    }
    entries.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(entries)
}


#[tauri::command]
async fn list_directory(path: String, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || list_directory_blocking(path, show_hidden))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn create_item(parent: String, name: String, kind: String) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("Digite um nome válido".into());
    }
    let candidate = Path::new(trimmed);
    if candidate.components().count() != 1 || candidate.file_name().is_none() {
        return Err("Use apenas o nome, sem caminho ou barras".into());
    }
    let path = PathBuf::from(parent).join(trimmed);
    if path.exists() {
        return Err("Já existe um item com esse nome".into());
    }
    match kind.as_str() {
        "folder" => fs::create_dir(&path).map_err(|e| e.to_string())?,
        "file" => {
            File::create(&path).map_err(|e| e.to_string())?;
        }
        _ => return Err("Tipo de item desconhecido".into()),
    }
    Ok(path_string(&path))
}

#[tauri::command]
fn rename_item(path: String, new_name: String) -> Result<String, String> {
    let old_path = PathBuf::from(&path);
    let trimmed = new_name.trim();
    let name_path = Path::new(trimmed);
    if trimmed.is_empty() || name_path.components().count() != 1 || trimmed == "." || trimmed == ".." {
        return Err("Digite um nome válido".into());
    }
    let parent = old_path.parent().ok_or("Não foi possível localizar a pasta de origem")?;
    let new_path = parent.join(trimmed);
    if new_path.exists() {
        return Err("Já existe um item com esse nome".into());
    }
    fs::rename(&old_path, &new_path).map_err(|e| format!("Não foi possível renomear: {e}"))?;
    Ok(path_string(&new_path))
}

fn copy_recursively(source: &Path, target: &Path) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source).map_err(|e| e.to_string())?;
    if metadata.is_dir() {
        fs::create_dir_all(target).map_err(|e| e.to_string())?;
        for child in fs::read_dir(source).map_err(|e| e.to_string())? {
            let child = child.map_err(|e| e.to_string())?;
            copy_recursively(&child.path(), &target.join(child.file_name()))?;
        }
    } else {
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(source, target).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn remove_recursively(path: &Path) -> Result<(), String> {
    if path.is_dir() {
        fs::remove_dir_all(path).map_err(|e| e.to_string())
    } else {
        fs::remove_file(path).map_err(|e| e.to_string())
    }
}

fn copy_items_blocking(paths: Vec<String>, destination: String) -> Result<usize, String> {
    let target_dir = PathBuf::from(destination);
    if !target_dir.is_dir() {
        return Err("A pasta de destino não existe".into());
    }
    let mut done = 0;
    for source_text in paths {
        let source = PathBuf::from(source_text);
        let name = source.file_name().ok_or("Item sem nome")?;
        let target = target_dir.join(name);
        if source.canonicalize().ok().map(|p| target_dir.canonicalize().unwrap_or_else(|_| target_dir.clone()).starts_with(p)).unwrap_or(false) {
            return Err("Não é possível copiar uma pasta para dentro dela mesma".into());
        }
        if target.exists() {
            return Err(format!("Já existe um item chamado {} no destino", name.to_string_lossy()));
        }
        copy_recursively(&source, &target)?;
        done += 1;
    }
    Ok(done)
}

fn move_items_blocking(paths: Vec<String>, destination: String) -> Result<usize, String> {
    let target_dir = PathBuf::from(destination);
    if !target_dir.is_dir() {
        return Err("A pasta de destino não existe".into());
    }
    let mut done = 0;
    for source_text in paths {
        let source = PathBuf::from(source_text);
        let name = source.file_name().ok_or("Item sem nome")?;
        let target = target_dir.join(name);
        if source.is_dir() && source.canonicalize().ok().map(|p| target_dir.canonicalize().unwrap_or_else(|_| target_dir.clone()).starts_with(p)).unwrap_or(false) {
            return Err("Não é possível mover uma pasta para dentro dela mesma".into());
        }
        if target.exists() {
            return Err(format!("Já existe um item chamado {} no destino", name.to_string_lossy()));
        }
        match fs::rename(&source, &target) {
            Ok(_) => {}
            Err(_) => {
                copy_recursively(&source, &target)?;
                remove_recursively(&source)?;
            }
        }
        done += 1;
    }
    Ok(done)
}

fn delete_items_blocking(paths: Vec<String>, permanent: bool) -> Result<usize, String> {
    let mut done = 0;
    for text in paths {
        let path = PathBuf::from(text);
        if !path.exists() {
            continue;
        }
        if permanent {
            remove_recursively(&path)?;
        } else {
            trash::delete(&path).map_err(|e| format!("Não foi possível enviar para a Lixeira: {e}"))?;
        }
        done += 1;
    }
    Ok(done)
}


#[tauri::command]
async fn copy_items(paths: Vec<String>, destination: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || copy_items_blocking(paths, destination))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn move_items(paths: Vec<String>, destination: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || move_items_blocking(paths, destination))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_items(paths: Vec<String>, permanent: bool) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || delete_items_blocking(paths, permanent))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Não foi possível abrir o item: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").args(["-R", &path]).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        let parent = Path::new(&path).parent().unwrap_or(Path::new("/"));
        Command::new("xdg-open").arg(parent).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn search_files_blocking(path: String, query: String, max_results: usize, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    let root = PathBuf::from(&path);
    if !root.is_dir() {
        return Err("A pasta de pesquisa não existe".into());
    }
    let needle = query.to_lowercase();
    let limit = max_results.clamp(1, 1000);
    let mut results = Vec::new();
    for item in WalkDir::new(root).follow_links(false).into_iter().filter_map(Result::ok) {
        let candidate = item.path();
        if candidate == Path::new(&path) {
            continue;
        }
        if let Some(entry) = make_entry(candidate, show_hidden) {
            if entry.name.to_lowercase().contains(&needle) {
                results.push(entry);
                if results.len() >= limit {
                    break;
                }
            }
        }
    }
    results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(results)
}

fn read_text_preview_blocking(path: String, max_bytes: usize) -> Result<String, String> {
    let file = File::open(&path).map_err(|e| e.to_string())?;
    let limit = max_bytes.clamp(1024, 2 * 1024 * 1024);
    let mut bytes = Vec::with_capacity(limit.min(64 * 1024));
    file.take(limit as u64).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    if bytes.iter().take(4096).any(|b| *b == 0) {
        return Err("Este arquivo parece ser binário e não pode ser exibido como texto".into());
    }
    Ok(String::from_utf8_lossy(&bytes).to_string())
}


#[tauri::command]
async fn search_files(path: String, query: String, max_results: usize, show_hidden: bool) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || search_files_blocking(path, query, max_results, show_hidden))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_text_preview(path: String, max_bytes: usize) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_text_preview_blocking(path, max_bytes))
        .await.map_err(|e| e.to_string())?
}

fn add_path_to_zip(zip: &mut ZipWriter<File>, source: &Path, archive_name: &Path, options: SimpleFileOptions) -> Result<(), String> {
    let metadata = fs::metadata(source).map_err(|e| e.to_string())?;
    let name = archive_name.to_string_lossy().replace('\\', "/");
    if metadata.is_dir() {
        let dir_name = if name.ends_with('/') { name } else { format!("{name}/") };
        zip.add_directory(dir_name, options).map_err(|e| e.to_string())?;
        for child in fs::read_dir(source).map_err(|e| e.to_string())? {
            let child = child.map_err(|e| e.to_string())?;
            add_path_to_zip(zip, &child.path(), &archive_name.join(child.file_name()), options)?;
        }
    } else {
        zip.start_file(name, options).map_err(|e| e.to_string())?;
        let mut file = File::open(source).map_err(|e| e.to_string())?;
        std::io::copy(&mut file, zip).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn zip_items_blocking(paths: Vec<String>, destination: String) -> Result<String, String> {
    if paths.is_empty() {
        return Err("Selecione pelo menos um item para compactar".into());
    }
    let output = PathBuf::from(destination);
    if output.exists() {
        return Err("O arquivo ZIP de destino já existe".into());
    }
    if let Some(parent) = output.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file = File::create(&output).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for item in paths {
        let source = PathBuf::from(item);
        let name = source.file_name().ok_or("Item sem nome")?;
        add_path_to_zip(&mut zip, &source, Path::new(name), options)?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(path_string(&output))
}

fn unzip_archive_blocking(archive_path: String, destination: String) -> Result<usize, String> {
    let dest = PathBuf::from(destination);
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let file = File::open(&archive_path).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("ZIP inválido: {e}"))?;
    let mut extracted = 0usize;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let relative = entry
            .enclosed_name()
            .ok_or("O ZIP contém um caminho inseguro e foi bloqueado")?
            .to_path_buf();
        let output = dest.join(relative);
        if output.exists() {
            return Err(format!("O item {} já existe no destino; nada foi sobrescrito", output.to_string_lossy()));
        }
        if entry.is_dir() {
            fs::create_dir_all(&output).map_err(|e| e.to_string())?;
        } else {
            if let Some(parent) = output.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = File::create(&output).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        }
        extracted += 1;
    }
    Ok(extracted)
}


#[tauri::command]
async fn zip_items(paths: Vec<String>, destination: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || zip_items_blocking(paths, destination))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn unzip_archive(archive_path: String, destination: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || unzip_archive_blocking(archive_path, destination))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn set_window_effect(window: WebviewWindow, effect: String, dark: bool, alpha: u8) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{apply_acrylic, apply_mica, clear_acrylic, clear_mica};
        match effect.as_str() {
            "acrylic" => {
                let _ = clear_mica(&window);
                let tint = if dark { (18, 21, 30, alpha) } else { (242, 245, 250, alpha) };
                apply_acrylic(&window, Some(tint)).map_err(|e| e.to_string())?;
            }
            "mica" => {
                let _ = clear_acrylic(&window);
                apply_mica(&window, Some(dark)).map_err(|e| e.to_string())?;
            }
            _ => {
                let _ = clear_acrylic(&window);
                let _ = clear_mica(&window);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, effect, dark, alpha);
    }
    Ok(())
}

#[tauri::command]
fn reveal_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_home_locations,
            get_start_path,
            get_drives,
            list_directory,
            create_item,
            rename_item,
            copy_items,
            move_items,
            delete_items,
            open_path,
            reveal_in_explorer,
            search_files,
            read_text_preview,
            zip_items,
            unzip_archive,
            set_window_effect,
            reveal_folder
        ])
        .run(tauri::generate_context!())
        .expect("Erro ao iniciar o Orbit Files");
}
