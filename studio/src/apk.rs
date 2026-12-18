//! Gerador de aplicativos: APK Android (sem Gradle: javac → d8 → aapt2 → zipalign → apksigner) e projeto iOS (XcodeGen + WKWebView).
//! O jogo vai offline dentro do app (engine + three.js locais) e um WebView em tela cheia o roda. A ponte `window.NexoNative`
//! dá ao jogo sensores que o navegador não tem (temperatura, pressão, umidade, luz, proximidade), bateria, vibração e o nível
//! de qualidade ideal para o aparelho.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

const THREE_VERSION: &str = "0.180.0";

#[derive(Clone, Default)]
pub struct Sdk {
    pub sdk: Option<PathBuf>,
    pub build_tools: Option<PathBuf>,
    pub platform_jar: Option<PathBuf>,
    pub platform_api: u32,
    pub jdk: Option<PathBuf>,
    pub adb: Option<PathBuf>,
    pub sdkmanager: Option<PathBuf>,
}

pub struct ApkUi {
    pub sdk: Sdk,
    pub sdk_override: String,
    pub jdk_override: String,
    pub app_name: String,
    pub package: String,
    pub version: String,
    pub version_code: u32,
    pub orientation: usize,
    pub quality: usize,
    pub keep_awake: bool,
    pub camera_mic: bool,
    pub location: bool,
    pub install: bool,
    pub log: Arc<Mutex<Vec<String>>>,
    pub busy: Arc<Mutex<bool>>,
    pub last_apk: Arc<Mutex<Option<PathBuf>>>,
    detected: bool,
}

impl Default for ApkUi {
    fn default() -> Self {
        Self {
            sdk: Sdk::default(),
            sdk_override: String::new(),
            jdk_override: String::new(),
            app_name: String::new(),
            package: String::new(),
            version: "1.0".into(),
            version_code: 1,
            orientation: 0,
            quality: 0,
            keep_awake: true,
            camera_mic: false,
            location: false,
            install: true,
            log: Arc::new(Mutex::new(vec![])),
            busy: Arc::new(Mutex::new(false)),
            last_apk: Arc::new(Mutex::new(None)),
            detected: false,
        }
    }
}

fn env_path(k: &str) -> Option<PathBuf> {
    std::env::var_os(k).map(PathBuf::from).filter(|p| p.exists())
}
fn exe(name: &str) -> String {
    if cfg!(windows) {
        match name {
            "d8" | "apksigner" | "sdkmanager" => format!("{name}.bat"),
            _ => format!("{name}.exe"),
        }
    } else {
        name.to_string()
    }
}
fn ver_key(s: &str) -> Vec<u32> {
    s.split(|c: char| !c.is_ascii_digit()).filter_map(|x| x.parse().ok()).collect()
}
fn newest_subdir(dir: &Path, must_have: &str) -> Option<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.join(must_have).exists()).collect();
    v.sort_by_key(|p| ver_key(&p.file_name().unwrap_or_default().to_string_lossy()));
    v.pop()
}

/// procura SDK Android e JDK nos lugares comuns (C:\Android, %LOCALAPPDATA%\Android\Sdk, ANDROID_HOME, Android Studio...)
pub fn detect(sdk_hint: &str, jdk_hint: &str) -> Sdk {
    let mut cands: Vec<PathBuf> = vec![];
    if !sdk_hint.trim().is_empty() {
        cands.push(PathBuf::from(sdk_hint.trim()));
    }
    for k in ["ANDROID_HOME", "ANDROID_SDK_ROOT", "ANDROID_SDK"] {
        if let Some(p) = env_path(k) {
            cands.push(p);
        }
    }
    if let Some(l) = env_path("LOCALAPPDATA") {
        cands.push(l.join("Android").join("Sdk"));
    }
    if let Some(h) = env_path("USERPROFILE").or_else(|| env_path("HOME")) {
        cands.push(h.join("AppData/Local/Android/Sdk"));
        cands.push(h.join("Android/Sdk"));
        cands.push(h.join("Library/Android/sdk"));
    }
    for p in ["C:\\Android", "C:\\Android\\Sdk", "C:\\Android\\sdk", "D:\\Android", "C:\\Program Files (x86)\\Android\\android-sdk", "C:\\Program Files\\Android\\Sdk", "/opt/android-sdk", "/usr/lib/android-sdk"] {
        cands.push(PathBuf::from(p));
    }
    let mut s = Sdk::default();
    for c in cands {
        if c.join("build-tools").is_dir() && c.join("platforms").is_dir() {
            s.build_tools = newest_subdir(&c.join("build-tools"), &exe("aapt2"));
            if let Some(pf) = newest_subdir(&c.join("platforms"), "android.jar") {
                s.platform_api = ver_key(&pf.file_name().unwrap().to_string_lossy()).first().copied().unwrap_or(0);
                s.platform_jar = Some(pf.join("android.jar"));
            }
            let adb = c.join("platform-tools").join(exe("adb"));
            s.adb = adb.exists().then_some(adb);
            for sm in [c.join("cmdline-tools/latest/bin"), c.join("tools/bin")] {
                if sm.join(exe("sdkmanager")).exists() {
                    s.sdkmanager = Some(sm.join(exe("sdkmanager")));
                    break;
                }
            }
            s.sdk = Some(c);
            break;
        }
    }
    // JDK
    let mut jc: Vec<PathBuf> = vec![];
    if !jdk_hint.trim().is_empty() {
        jc.push(PathBuf::from(jdk_hint.trim()));
    }
    if let Some(sdk) = &s.sdk {
        if let Ok(rd) = std::fs::read_dir(sdk) {
            for e in rd.flatten() {
                if e.file_name().to_string_lossy().starts_with("jdk") {
                    jc.push(e.path());
                }
            }
        }
    }
    if let Some(p) = env_path("JAVA_HOME") {
        jc.push(p);
    }
    for root in ["C:\\Android", "C:\\Program Files\\Java", "C:\\Program Files\\Eclipse Adoptium", "C:\\Program Files\\Microsoft", "C:\\Program Files\\Zulu", "C:\\Program Files\\Android\\Android Studio", "/usr/lib/jvm"] {
        if let Ok(rd) = std::fs::read_dir(root) {
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().to_lowercase();
                if n.starts_with("jdk") || n.contains("jbr") || n.starts_with("java") || n.starts_with("zulu") {
                    jc.push(e.path());
                }
            }
        }
    }
    jc.push(PathBuf::from("C:\\Program Files\\Android\\Android Studio\\jbr"));
    s.jdk = jc.into_iter().find(|p| p.join("bin").join(exe("javac")).exists());
    s
}

fn open_url(u: &str) {
    #[cfg(windows)]
    let _ = Command::new("cmd").args(["/c", "start", "", u]).spawn();
    #[cfg(not(windows))]
    let _ = Command::new("xdg-open").arg(u).spawn();
}

impl ApkUi {
    pub fn detect(&mut self) {
        self.sdk = detect(&self.sdk_override, &self.jdk_override);
        if self.sdk_override.is_empty() {
            if let Some(p) = &self.sdk.sdk {
                self.sdk_override = p.display().to_string();
            }
        }
        if self.jdk_override.is_empty() {
            if let Some(p) = &self.sdk.jdk {
                self.jdk_override = p.display().to_string();
            }
        }
        self.detected = true;
    }
    fn logln(&self, s: impl Into<String>) {
        self.log.lock().unwrap().push(s.into());
    }

    fn fill_package(&mut self) {
        if self.package.is_empty() {
            let slug: String = self.app_name.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            self.package = format!("com.nexo.{}", if slug.is_empty() || slug.chars().next().unwrap().is_ascii_digit() { format!("j{slug}") } else { slug });
        }
    }
    pub fn build_cli(&mut self, project: &Path, engine: &Path) -> i32 {
        self.fill_package();
        let cfg = BuildCfg { sdk: self.sdk.clone(), name: self.app_name.clone(), package: self.package.clone(), version: self.version.clone(), code: self.version_code, orientation: ["sensorLandscape", "sensorPortrait", "fullSensor"][self.orientation].into(), quality: self.quality as i32 - 1, keep_awake: self.keep_awake, camera_mic: self.camera_mic, location: self.location, install: self.install };
        println!("SDK: {:?}\nbuild-tools: {:?}\nJDK: {:?}", self.sdk.sdk, self.sdk.build_tools, self.sdk.jdk);
        match build_apk(&cfg, project, engine, &|s: String| println!("{s}")) {
            Ok(p) => { println!("APK: {}", p.display()); 0 }
            Err(e) => { eprintln!("ERRO: {e}"); 1 }
        }
    }
    pub fn ios_cli(&mut self, project: &Path, engine: &Path) -> i32 {
        self.fill_package();
        match self.ios(project, engine) { Ok(p) => { println!("iOS: {}", p.display()); 0 } Err(e) => { eprintln!("ERRO: {e}"); 1 } }
    }
    /// gera o APK (chamado pelo servidor do Studio numa thread); log vai para a função dada
    pub fn build_web(&mut self, project: &Path, engine: &Path, log: &dyn Fn(String)) -> Result<PathBuf, String> {
        self.fill_package();
        let cfg = BuildCfg { sdk: self.sdk.clone(), name: self.app_name.clone(), package: self.package.trim().to_string(), version: self.version.clone(), code: self.version_code, orientation: ["sensorLandscape", "sensorPortrait", "fullSensor"][self.orientation].into(), quality: self.quality as i32 - 1, keep_awake: self.keep_awake, camera_mic: self.camera_mic, location: self.location, install: self.install };
        log(format!("SDK: {}  ·  JDK: {}", self.sdk.sdk.as_ref().map(|p| p.display().to_string()).unwrap_or("não encontrado".into()), self.sdk.jdk.as_ref().map(|p| p.display().to_string()).unwrap_or("não encontrado".into())));
        build_apk(&cfg, project, engine, log)
    }

    /// projeto iOS: app-ios/ com XcodeGen (project.yml), Swift (WKWebView + esquema app://) e o jogo em www/
    pub fn ios(&self, project: &Path, engine: &Path) -> Result<PathBuf, String> {
        let out = project.join("app-ios");
        let www = out.join("www");
        let _ = std::fs::remove_dir_all(&www);
        crate::project::export(project, engine, &www)?;
        crate::project::bake_sounds(&www.join("sons"), &crate::project::used_sounds(project), 44100.0, &|_s| {})?;
        vendor_three(&project.join("build").join("cache"), &www, &|_s| {})?;
        let name: String = self.app_name.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        let name = if name.is_empty() { "NexoJogo".to_string() } else { name };
        let ori = ["UIInterfaceOrientationLandscapeLeft, UIInterfaceOrientationLandscapeRight", "UIInterfaceOrientationPortrait", "UIInterfaceOrientationPortrait, UIInterfaceOrientationLandscapeLeft, UIInterfaceOrientationLandscapeRight"][self.orientation];
        std::fs::create_dir_all(out.join("Sources")).map_err(|e| e.to_string())?;
        std::fs::write(
            out.join("project.yml"),
            format!(
                "name: {name}\noptions:\n  bundleIdPrefix: {pre}\ntargets:\n  {name}:\n    type: application\n    platform: iOS\n    deploymentTarget: \"15.0\"\n    sources:\n      - Sources\n      - path: www\n        type: folder\n        buildPhase: resources\n    info:\n      path: Sources/Info.plist\n      properties:\n        CFBundleDisplayName: \"{disp}\"\n        CFBundleShortVersionString: \"{ver}\"\n        CFBundleVersion: \"{code}\"\n        UILaunchScreen: {{}}\n        UIStatusBarHidden: true\n        UIRequiresFullScreen: true\n        UISupportedInterfaceOrientations: [{ori}]\n        NSCameraUsageDescription: \"O jogo usa a câmera\"\n        NSMicrophoneUsageDescription: \"O jogo usa o microfone\"\n        NSMotionUsageDescription: \"O jogo usa o movimento do aparelho\"\n        NSLocationWhenInUseUsageDescription: \"O jogo usa sua localização\"\n    settings:\n      PRODUCT_BUNDLE_IDENTIFIER: {pkg}\n      TARGETED_DEVICE_FAMILY: \"1,2\"\n",
                pre = self.package.rsplit_once('.').map(|x| x.0).unwrap_or("com.nexo"),
                disp = self.app_name.replace('"', "'"),
                ver = self.version,
                code = self.version_code,
                pkg = self.package
            ),
        )
        .map_err(|e| e.to_string())?;
        std::fs::write(out.join("Sources").join("App.swift"), IOS_SWIFT.replace("__AWAKE__", if self.keep_awake { "true" } else { "false" }).replace("__QUALITY__", &(self.quality as i32 - 1).to_string())).map_err(|e| e.to_string())?;
        std::fs::write(out.join("LEIA-ME.txt"), "Projeto iOS gerado pelo Nexo Editor.\n\nNum Mac com Xcode 15+:\n  1. brew install xcodegen\n  2. cd app-ios && xcodegen\n  3. abra o .xcodeproj, escolha seu Team em Signing e rode no iPhone.\n\nO jogo fica em www/ (offline). Para atualizar, gere de novo pelo editor.\n").map_err(|e| e.to_string())?;
        Ok(out)
    }
}

struct BuildCfg {
    sdk: Sdk,
    name: String,
    package: String,
    version: String,
    code: u32,
    orientation: String,
    quality: i32,
    keep_awake: bool,
    camera_mic: bool,
    location: bool,
    install: bool,
}

fn run(cmd: &mut Command, what: &str, log: &dyn Fn(String)) -> Result<String, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // sem janela de console
    }
    let o = cmd.output().map_err(|e| format!("{what}: não consegui executar ({e})"))?;
    let out = String::from_utf8_lossy(&o.stdout).to_string() + &String::from_utf8_lossy(&o.stderr);
    if !o.status.success() {
        return Err(format!("{what} falhou:\n{}", out.lines().filter(|l| !l.trim().is_empty()).take(25).collect::<Vec<_>>().join("\n")));
    }
    for l in out.lines().filter(|l| l.contains("error") || l.contains("erro")).take(5) {
        log(format!("  {l}"));
    }
    Ok(out)
}

/// baixa o pacote do three.js (npm) uma vez para o cache e copia build/ + examples/jsm/ para www/vendor/three; reescreve o importmap
fn vendor_three(cache: &Path, www: &Path, log: &dyn Fn(String)) -> Result<(), String> {
    let pkg = cache.join(format!("three-{THREE_VERSION}"));
    if !pkg.join("package").join("build").join("three.webgpu.min.js").exists() {
        std::fs::create_dir_all(&pkg).map_err(|e| e.to_string())?;
        let tgz = pkg.join("three.tgz");
        log(format!("baixando three.js {THREE_VERSION} (só na primeira vez)…"));
        let url = format!("https://registry.npmjs.org/three/-/three-{THREE_VERSION}.tgz");
        run(Command::new("curl").args(["-L", "-s", "-f", "-o"]).arg(&tgz).arg(&url), "download do three.js", log)?;
        run(Command::new("tar").arg("-xzf").arg(&tgz).arg("-C").arg(&pkg), "extrair three.js", log)?;
    }
    let src = pkg.join("package");
    let dst = www.join("vendor").join("three");
    copy_filtered(&src.join("build"), &dst.join("build"), &|n| n.ends_with(".js"))?;
    copy_filtered(&src.join("examples").join("jsm"), &dst.join("examples").join("jsm"), &|n| n.ends_with(".js") || n.ends_with(".wasm") || n.ends_with(".json"))?;
    // importmap → arquivos locais (em todos os .html exportados)
    for e in std::fs::read_dir(www).map_err(|e| e.to_string())?.flatten() {
        let p = e.path();
        if p.extension().map(|x| x == "html").unwrap_or(false) {
            let t = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
            let t = t.replace(&format!("https://cdn.jsdelivr.net/npm/three@{THREE_VERSION}/"), "./vendor/three/");
            let t = if t.contains("nexo-boot") { t } else { t.replacen("<head>", &format!("<head>\n{BOOT_GUARD}"), 1) };
            std::fs::write(&p, t).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
fn copy_filtered(src: &Path, dst: &Path, keep: &dyn Fn(&str) -> bool) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for e in std::fs::read_dir(src).map_err(|e| format!("{}: {e}", src.display()))?.flatten() {
        let p = e.path();
        let n = e.file_name().to_string_lossy().to_string();
        if p.is_dir() {
            copy_filtered(&p, &dst.join(&n), keep)?;
        } else if keep(&n) {
            std::fs::copy(&p, dst.join(&n)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn build_apk(c: &BuildCfg, project: &Path, engine: &Path, log: &dyn Fn(String)) -> Result<PathBuf, String> {
    let project = &std::path::absolute(project).map_err(|e| e.to_string())?;
    let engine = &std::path::absolute(engine).map_err(|e| e.to_string())?;
    let bt = c.sdk.build_tools.clone().ok_or("build-tools não encontrado")?;
    let jar = c.sdk.platform_jar.clone().ok_or("plataforma Android não encontrada")?;
    let jdk = c.sdk.jdk.clone().ok_or("JDK não encontrado")?;
    if !c.package.contains('.') || c.package.chars().any(|ch| !(ch.is_ascii_alphanumeric() || ch == '.' || ch == '_')) {
        return Err("pacote inválido (use algo como com.seunome.jogo)".into());
    }
    let b = project.join("build").join("android");
    let _ = std::fs::remove_dir_all(&b);
    let www = b.join("assets").join("www");
    log("1/7 copiando o jogo e a engine…".into());
    let n = crate::project::export(project, engine, &www)?;
    for skip in ["build", "app-ios"] {
        let _ = std::fs::remove_dir_all(www.join(skip));
    }
    log(format!("    {n} arquivos"));
    // áudio ONDA offline: sem o Studio aberto o celular não sintetiza → grava os sons usados dentro do APK
    let ids = crate::project::used_sounds(project);
    log(format!("    sons ONDA: {}", ids.join(" ")));
    let (k, bytes) = crate::project::bake_sounds(&www.join("sons"), &ids, 44100.0, log)?;
    log(format!("    {k} arquivos de som gravados ({:.1} MB)", bytes as f64 / 1048576.0));
    log("2/7 three.js offline…".into());
    vendor_three(&project.join("build").join("cache"), &www, log)?;
    // manifesto + código
    log("3/7 gerando manifesto e atividade…".into());
    let mut perms = vec!["android.permission.INTERNET", "android.permission.ACCESS_NETWORK_STATE", "android.permission.ACCESS_WIFI_STATE", "android.permission.VIBRATE", "android.permission.WAKE_LOCK", "android.permission.BLUETOOTH", "android.permission.BLUETOOTH_ADMIN", "android.permission.BLUETOOTH_CONNECT", "android.permission.BLUETOOTH_SCAN"];
    if c.camera_mic {
        perms.extend(["android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS"]);
    }
    if c.location {
        perms.extend(["android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"]);
    }
    let api = c.sdk.platform_api.max(24);
    let manifest = format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="{pkg}" android:versionCode="{code}" android:versionName="{ver}">
  <uses-sdk android:minSdkVersion="24" android:targetSdkVersion="{api}"/>
  <uses-feature android:glEsVersion="0x00030000" android:required="true"/>
{perms}
  <application android:label="{name}" android:hardwareAccelerated="true" android:largeHeap="true" android:usesCleartextTraffic="true" android:icon="@drawable/ic_launcher" android:theme="@android:style/Theme.DeviceDefault.NoActionBar.Fullscreen">
    <activity android:name=".MainActivity" android:exported="true" android:screenOrientation="{ori}" android:configChanges="orientation|screenSize|screenLayout|keyboardHidden|keyboard|navigation|uiMode|smallestScreenSize|density" android:launchMode="singleTask">
      <intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter>
    </activity>
  </application>
</manifest>
"#,
        pkg = c.package,
        code = c.code,
        ver = xml(&c.version),
        api = api,
        perms = perms.iter().map(|p| format!("  <uses-permission android:name=\"{p}\"/>")).collect::<Vec<_>>().join("\n"),
        name = xml(&c.name),
        ori = c.orientation,
    );
    std::fs::write(b.join("AndroidManifest.xml"), manifest).map_err(|e| e.to_string())?;
    let src_dir = b.join("src").join(c.package.replace('.', "/"));
    std::fs::create_dir_all(&src_dir).map_err(|e| e.to_string())?;
    let java = ANDROID_JAVA.replace("__PKG__", &c.package).replace("__AWAKE__", if c.keep_awake { "true" } else { "false" }).replace("__QUALITY__", &c.quality.to_string());
    std::fs::write(src_dir.join("MainActivity.java"), java).map_err(|e| e.to_string())?;
    let javahome = |cmd: &mut Command| {
        cmd.env("JAVA_HOME", &jdk);
        let p = std::env::var_os("PATH").unwrap_or_default();
        let mut paths = vec![jdk.join("bin")];
        paths.extend(std::env::split_paths(&p));
        cmd.env("PATH", std::env::join_paths(paths).unwrap());
    };
    // ícone: icone.png do projeto ou um ícone vetorial padrão (sem ícone o Android mostrava o robô verde na abertura)
    let mut flats: Vec<PathBuf> = vec![];
    {
        let rd = b.join("res").join("drawable");
        std::fs::create_dir_all(&rd).map_err(|e| e.to_string())?;
        let icon = if project.join("icone.png").exists() {
            std::fs::copy(project.join("icone.png"), rd.join("ic_launcher.png")).map_err(|e| e.to_string())?;
            rd.join("ic_launcher.png")
        } else {
            std::fs::write(rd.join("ic_launcher.xml"), DEFAULT_ICON).map_err(|e| e.to_string())?;
            rd.join("ic_launcher.xml")
        };
        let out = b.join("res.flat");
        std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        run(Command::new(bt.join(exe("aapt2"))).arg("compile").arg(&icon).arg("-o").arg(&out), "aapt2 compile", log)?;
        for e in std::fs::read_dir(&out).map_err(|e| e.to_string())?.flatten() {
            flats.push(e.path());
        }
    }
    log("4/7 empacotando recursos (aapt2)…".into());
    let base = b.join("base.apk");
    let mut cmd = Command::new(bt.join(exe("aapt2")));
    cmd.arg("link").arg("-o").arg(&base).arg("-I").arg(&jar).arg("--manifest").arg(b.join("AndroidManifest.xml")).arg("--auto-add-overlay");
    for f in &flats {
        cmd.arg(f);
    }
    run(&mut cmd, "aapt2 link", log)?;
    log("5/7 compilando Java e convertendo para dex…".into());
    let classes = b.join("classes");
    std::fs::create_dir_all(&classes).map_err(|e| e.to_string())?;
    let mut jc = Command::new(jdk.join("bin").join(exe("javac")));
    jc.args(["-source", "1.8", "-target", "1.8", "-nowarn", "-encoding", "UTF-8", "-Xlint:-options"]).arg("-bootclasspath").arg(&jar).arg("-d").arg(&classes).arg(src_dir.join("MainActivity.java"));
    javahome(&mut jc);
    run(&mut jc, "javac", log)?;
    let mut class_files = vec![];
    collect(&classes, "class", &mut class_files);
    let dex = b.join("dex");
    std::fs::create_dir_all(&dex).map_err(|e| e.to_string())?;
    let mut d8 = Command::new(bt.join(exe("d8")));
    d8.arg("--release").arg("--lib").arg(&jar).arg("--min-api").arg("24").arg("--output").arg(&dex).args(&class_files);
    javahome(&mut d8);
    run(&mut d8, "d8", log)?;
    // classes.dex dentro do apk
    let aapt = bt.join(exe("aapt"));
    if aapt.exists() {
        let mut a = Command::new(&aapt);
        a.current_dir(&dex).arg("add").arg(&base).arg("classes.dex");
        run(&mut a, "aapt add", log)?;
    } else {
        let mut j = Command::new(jdk.join("bin").join(exe("jar")));
        j.current_dir(&dex).arg("uf").arg(&base).arg("classes.dex");
        run(&mut j, "jar uf", log)?;
    }
    // assets (o jogo) pelo jar do JDK: o "aapt2 link -A" do build-tools no Windows grava "assets/www\\index.html" (barra invertida)
    // e o Android não acha nada → tela preta / "arquivo não encontrado no APK". O jar sempre usa "/".
    {
        let mut j = Command::new(jdk.join("bin").join(exe("jar")));
        j.arg("uMf").arg(&base).arg("-C").arg(&b).arg("assets");
        run(&mut j, "jar (assets)", log)?;
    }
    log("6/7 alinhando e assinando…".into());
    let aligned = b.join("aligned.apk");
    run(Command::new(bt.join(exe("zipalign"))).args(["-p", "-f", "4"]).arg(&base).arg(&aligned), "zipalign", log)?;
    let ks_dir = dirs_home().join(".nexo");
    let _ = std::fs::create_dir_all(&ks_dir);
    let ks = ks_dir.join("nexo-debug.keystore");
    if !ks.exists() {
        let mut k = Command::new(jdk.join("bin").join(exe("keytool")));
        k.args(["-genkeypair", "-keystore"]).arg(&ks).args(["-storepass", "android", "-keypass", "android", "-alias", "nexo", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-dname", "CN=Nexo Debug,O=Nexo,C=BR"]);
        run(&mut k, "keytool", log)?;
    }
    let file = format!("{}-{}.apk", c.name.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_').collect::<String>().to_lowercase().chars().take(40).collect::<String>(), c.version);
    let final_apk = project.join("build").join(if file.starts_with('-') { format!("jogo{file}") } else { file });
    let mut s = Command::new(bt.join(exe("apksigner")));
    s.arg("sign").arg("--ks").arg(&ks).args(["--ks-pass", "pass:android", "--key-pass", "pass:android", "--ks-key-alias", "nexo", "--out"]).arg(&final_apk).arg(&aligned);
    javahome(&mut s);
    run(&mut s, "apksigner", log)?;
    let mb = std::fs::metadata(&final_apk).map(|m| m.len() as f64 / 1048576.0).unwrap_or(0.0);
    log(format!("    {:.1} MB", mb));
    if c.install {
        if let Some(adb) = &c.sdk.adb {
            log("7/7 instalando no celular (adb)…".into());
            let devs = run(Command::new(adb).arg("devices"), "adb devices", log)?;
            let n = devs.lines().skip(1).filter(|l| l.trim().ends_with("device")).count();
            if n == 0 {
                log("    nenhum celular conectado (ative Depuração USB). O APK foi gerado mesmo assim.".into());
            } else {
                run(Command::new(adb).arg("install").arg("-r").arg(&final_apk), "adb install", log)?;
                let _ = run(Command::new(adb).args(["shell", "monkey", "-p", &c.package, "-c", "android.intent.category.LAUNCHER", "1"]), "abrir app", log);
                log("✔ instalado e aberto no celular".into());
            }
        }
    } else {
        log("7/7 (instalação pulada)".into());
    }
    Ok(final_apk)
}

fn collect(dir: &Path, ext: &str, out: &mut Vec<PathBuf>) {
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                collect(&p, ext, out);
            } else if p.extension().map(|x| x == ext).unwrap_or(false) {
                out.push(p);
            }
        }
    }
}
fn dirs_home() -> PathBuf {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
}
fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;")
}

const ANDROID_JAVA: &str = r#"package __PKG__;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.InputStream;
import java.util.HashMap;

/** Gerado pelo Nexo Editor: WebView em tela cheia servindo o jogo de assets/www em https://appassets.androidplatform.net/
 *  Uma camada NATIVA de status fica por cima do WebView até o jogo avisar que está pronto (NexoNative.ready()). Se algo der
 *  errado (erro de JS, WebView antigo, processo do WebView caiu, jogo não iniciou) o motivo aparece na tela, nunca tela preta. */
public class MainActivity extends Activity {
    WebView web;
    FrameLayout root;
    TextView status;
    volatile boolean ready = false, hardError = false, watchShown = false;
    volatile long started = 0, lastBeat = 0;
    volatile String stage = "abrindo a página";
    final java.util.ArrayList<String> errors = new java.util.ArrayList<>();
    final Handler ui = new Handler(Looper.getMainLooper());
    final HashMap<String, SensorEventListener> sensors = new HashMap<>();
    static final String HOST = "appassets.androidplatform.net";
    static final String TAG = "NexoJogo";

    void setStatus(final String msg, final boolean error) {
        android.util.Log.println(error ? android.util.Log.ERROR : android.util.Log.INFO, TAG, msg);
        ui.post(new Runnable() { public void run() {
            if (status == null) return;
            if (ready && !error) return;
            status.setVisibility(View.VISIBLE); status.setText(msg);
            status.setTextColor(error ? 0xffffd7d7 : 0xffb8b2a6); status.setGravity(error ? (Gravity.TOP | Gravity.START) : Gravity.CENTER);
            status.setBackgroundColor(error ? 0xf00b0d12 : 0xff07090d);
        } });
    }
    String webViewVersion() {
        try { if (Build.VERSION.SDK_INT >= 26) { android.content.pm.PackageInfo p = WebView.getCurrentWebViewPackage(); if (p != null) return p.packageName + " " + p.versionName; } } catch (Throwable t) { }
        return "desconhecida";
    }
    String report(String why) {
        StringBuilder sb = new StringBuilder("O jogo não abriu.\n\n").append(why).append("\n\n");
        synchronized (errors) { if (!errors.isEmpty()) { sb.append("Erros do jogo:\n"); for (String e : errors) sb.append("• ").append(e).append('\n'); sb.append('\n'); } }
        sb.append("Aparelho: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append(" · Android ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT).append(")\n");
        sb.append("WebView: ").append(webViewVersion()).append("\n");
        long now = android.os.SystemClock.elapsedRealtime();
        sb.append("Etapa: ").append(stage).append(" · ").append((now - started) / 1000).append(" s desde a abertura · último sinal do JS: ").append(lastBeat == 0 ? "nenhum" : ((now - lastBeat) / 1000) + " s atrás").append("\n\n");
        sb.append("Dicas: atualize \"Android System WebView\" e \"Chrome\" na Play Store. No PC: adb logcat -s NexoJogo  ·  chrome://inspect mostra o console.\n\nToque para tentar de novo.");
        return sb.toString();
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (__AWAKE__) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) { WindowManager.LayoutParams lp = getWindow().getAttributes(); lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES; getWindow().setAttributes(lp); }
        getWindow().getDecorView().setBackgroundColor(0xff07090d);
        WebView.setWebContentsDebuggingEnabled(true); // chrome://inspect no PC mostra o console do jogo
        root = new FrameLayout(this); root.setBackgroundColor(0xff07090d);
        status = new TextView(this); status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14); status.setPadding(48, 48, 48, 48); status.setTypeface(android.graphics.Typeface.MONOSPACE);
        status.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { if (!ready) recreate(); } });
        createWeb();
        root.addView(status, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        setStatus("Carregando o jogo…", false);
        immersive();
        if (Build.VERSION.SDK_INT >= 23) {
            java.util.ArrayList<String> want = new java.util.ArrayList<>();
            // só o que o jogo pediu no editor (câmera/microfone/GPS); Bluetooth NÃO é pedido ao abrir (o diálogo travava a abertura em alguns aparelhos)
            for (String p : new String[]{"android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.ACCESS_FINE_LOCATION"})
                try { if (hasPerm(p) && checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) want.add(p); } catch (Exception e) { }
            if (!want.isEmpty()) requestPermissions(want.toArray(new String[0]), 1);
        }
        web.loadUrl("https://" + HOST + "/index.html");
        // vigia por batimentos: o JS manda NexoNative.beat(etapa) a cada 1,5 s. Carregar devagar NÃO é erro;
        // erro é o JS nunca começar, ou parar de responder (thread travada: GPU compilando shaders, memória).
        started = android.os.SystemClock.elapsedRealtime();
        ui.postDelayed(new Runnable() { public void run() {
            if (ready || web == null) return;
            long now = android.os.SystemClock.elapsedRealtime(), el = now - started, quiet = lastBeat == 0 ? el : now - lastBeat;
            if (!hardError) {
                if (lastBeat == 0 && el > 20000) { watchShown = true; setStatus(report("O JavaScript do jogo não começou a rodar em 20 s (WebView sem suporte a módulos/import maps, ou a página não carregou)."), true); }
                else if (lastBeat != 0 && quiet > 25000) { watchShown = true; setStatus(report("O jogo parou de responder durante: " + stage + " (sem sinal há " + quiet / 1000 + " s). Provável: a GPU travou compilando shaders ou faltou memória. Aguarde mais um pouco ou tente com qualidade Baixa."), true); }
                else if (el > 240000) { watchShown = true; setStatus(report("O jogo ainda está carregando após 4 min (o JS responde, mas não termina)."), true); }
                else if (lastBeat != 0) { watchShown = false; setStatus(stage + "\n\n" + el / 1000 + " s", false); }
            }
            ui.postDelayed(this, 2000);
        } }, 2000);
    }

    void createWeb() {
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setDatabaseEnabled(true); s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false); s.setLoadWithOverviewMode(true); s.setUseWideViewPort(true); s.setSupportZoom(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT); s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        web.setBackgroundColor(0xff07090d);
        web.addJavascriptInterface(new Bridge(), "NexoNative");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (!HOST.equals(r.getUrl().getHost())) return null;
                String p = r.getUrl().getPath(); if (p == null || p.equals("/")) p = "/index.html";
                HashMap<String, String> h = new HashMap<>(); h.put("Access-Control-Allow-Origin", "*"); h.put("Cache-Control", "no-cache");
                try { InputStream in = getAssets().open("www" + p);
                    String m = mime(p); return new WebResourceResponse(m, m.startsWith("text/") || m.endsWith("json") || m.endsWith("javascript") ? "utf-8" : null, 200, "OK", h, in); }
                catch (Exception e) { android.util.Log.w(TAG, "arquivo não encontrado no APK: www" + p); return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, new java.io.ByteArrayInputStream(new byte[0])); }
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, android.webkit.WebResourceError e) {
                if (r.isForMainFrame()) { hardError = true; } if (r.isForMainFrame()) setStatus(report("Falha ao abrir a página: " + e.getDescription()), true);
            }
            @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                // o processo do WebView caiu (memória/GPU): não derruba o app, explica e deixa tentar de novo
                boolean crash = Build.VERSION.SDK_INT >= 26 && d.didCrash();
                ready = false; hardError = true; root.removeView(web); web.destroy(); web = null;
                setStatus(report(crash ? "O WebView travou (falha de GPU/driver ou script)." : "O Android fechou o jogo por falta de memória. Feche outros apps ou use qualidade Baixa."), true);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                boolean err = m.messageLevel() == android.webkit.ConsoleMessage.MessageLevel.ERROR;
                String line = m.message() + " @" + m.sourceId().replace("https://" + HOST + "/", "") + ":" + m.lineNumber();
                android.util.Log.println(err ? android.util.Log.ERROR : android.util.Log.INFO, TAG, line);
                if (err) synchronized (errors) { errors.add(line); while (errors.size() > 8) errors.remove(0); }
                return true;
            }
            @Override public void onPermissionRequest(final PermissionRequest req) { runOnUiThread(new Runnable() { public void run() { req.grant(req.getResources()); } }); }
            // sem isto o WebView desenha um pôster padrão (ícone cinza) para <video> sem imagem
            @Override public android.graphics.Bitmap getDefaultVideoPoster() { return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888); }
        });
        root.addView(web, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }
    boolean hasPerm(String p) { try { String[] r = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_PERMISSIONS).requestedPermissions; if (r != null) for (String x : r) if (x.equals(p)) return true; } catch (Exception e) { } return false; }
    void immersive() { getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE); }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) immersive(); }
    @Override protected void onPause() { super.onPause(); if (web == null) return; web.onPause(); web.evaluateJavascript("window.game&&game.pause&&game.state==='playing'&&game.pause()", null); }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onDestroy() { ui.removeCallbacksAndMessages(null); if (web != null) { web.destroy(); web = null; } super.onDestroy(); }
    @Override public void onBackPressed() { if (web == null) { finish(); return; } web.evaluateJavascript("(window.game&&game.state==='playing')?(game.pause(),'1'):'0'", new android.webkit.ValueCallback<String>() { public void onReceiveValue(String v) { if (!"\"1\"".equals(v)) finish(); } }); }
    static String mime(String p) {
        String l = p.toLowerCase();
        if (l.endsWith(".html")) return "text/html"; if (l.endsWith(".js") || l.endsWith(".mjs")) return "text/javascript"; if (l.endsWith(".json")) return "application/json";
        if (l.endsWith(".css")) return "text/css"; if (l.endsWith(".png")) return "image/png"; if (l.endsWith(".jpg") || l.endsWith(".jpeg")) return "image/jpeg"; if (l.endsWith(".webp")) return "image/webp";
        if (l.endsWith(".svg")) return "image/svg+xml"; if (l.endsWith(".mp3")) return "audio/mpeg"; if (l.endsWith(".ogg")) return "audio/ogg"; if (l.endsWith(".wav")) return "audio/wav";
        if (l.endsWith(".glb")) return "model/gltf-binary"; if (l.endsWith(".gltf")) return "model/gltf+json"; if (l.endsWith(".wasm")) return "application/wasm"; if (l.endsWith(".mp4")) return "video/mp4";
        return "application/octet-stream";
    }

    /** window.NexoNative no JavaScript */
    class Bridge {
        /** o jogo terminou de carregar: some a camada de status nativa */
        @JavascriptInterface public void ready() { ready = true; ui.post(new Runnable() { public void run() { status.setVisibility(View.GONE); } }); android.util.Log.i(TAG, "jogo pronto"); }
        /** etapa do carregamento (espelha a barra do jogo) ou erro fatal (error=true) */
        @JavascriptInterface public void beat(String st) { lastBeat = android.os.SystemClock.elapsedRealtime(); if (st != null && st.length() > 0) stage = st; }
        @JavascriptInterface public void status(String msg, boolean error) { lastBeat = android.os.SystemClock.elapsedRealtime(); if (!error) stage = msg; if (error) { hardError = true; synchronized (errors) { errors.add(msg); } setStatus(report("Erro ao iniciar o jogo."), true); } else if (!hardError) setStatus(msg, false); }
        @JavascriptInterface public String quality() {
            int forced = __QUALITY__; if (forced >= 0) return String.valueOf(forced);
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE); ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
            double gb = mi.totalMem / 1073741824.0; int cores = Runtime.getRuntime().availableProcessors(); boolean low = am.isLowRamDevice();
            int q = (low || gb < 3) ? 0 : (gb >= 7 && cores >= 8) ? 1 : 0; return String.valueOf(q);
        }
        /** IPv4 da Wi-Fi/rede local (para achar servidores Nexo na mesma rede); "" se não houver */
        @JavascriptInterface public String localIp() {
            try { for (java.net.NetworkInterface ni : java.util.Collections.list(java.net.NetworkInterface.getNetworkInterfaces())) { if (!ni.isUp() || ni.isLoopback()) continue;
                for (java.net.InetAddress a : java.util.Collections.list(ni.getInetAddresses())) if (a instanceof java.net.Inet4Address && a.isSiteLocalAddress()) return a.getHostAddress(); } } catch (Exception e) { }
            return "";
        }
        @JavascriptInterface public String info() {
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE); ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
            return "{\"model\":\"" + Build.MODEL + "\",\"maker\":\"" + Build.MANUFACTURER + "\",\"android\":" + Build.VERSION.SDK_INT + ",\"ramGB\":" + (mi.totalMem / 1073741824.0) + ",\"cores\":" + Runtime.getRuntime().availableProcessors() + "}";
        }
        @JavascriptInterface public String battery() {
            Intent i = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED)); if (i == null) return "null";
            int lvl = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), sc = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100), st = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1), t = i.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0);
            boolean ch = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL;
            return "{\"level\":" + (lvl / (double) sc) + ",\"charging\":" + ch + ",\"temperature\":" + (t / 10.0) + "}";
        }
        @JavascriptInterface public void vibrate(String pattern) {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE); if (v == null) return; String[] parts = pattern.split(",");
            if (parts.length == 1) { long ms = Long.parseLong(parts[0].trim()); if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE)); else v.vibrate(ms); }
            else { long[] p = new long[parts.length + 1]; for (int k = 0; k < parts.length; k++) p[k + 1] = Long.parseLong(parts[k].trim()); if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(p, -1)); else v.vibrate(p, -1); }
        }
        @JavascriptInterface public void startSensor(String kind, final String id, final int hz) {
            final SensorManager sm = (SensorManager) getSystemService(Context.SENSOR_SERVICE); int type;
            switch (kind) { case "temperature": type = Sensor.TYPE_AMBIENT_TEMPERATURE; break; case "pressure": type = Sensor.TYPE_PRESSURE; break; case "humidity": type = Sensor.TYPE_RELATIVE_HUMIDITY; break;
                case "light": type = Sensor.TYPE_LIGHT; break; case "proximity": type = Sensor.TYPE_PROXIMITY; break; case "magnetometer": type = Sensor.TYPE_MAGNETIC_FIELD; break; case "gyroscope": type = Sensor.TYPE_GYROSCOPE; break;
                case "gravity": type = Sensor.TYPE_GRAVITY; break; case "linear": type = Sensor.TYPE_LINEAR_ACCELERATION; break; case "steps": type = Sensor.TYPE_STEP_COUNTER; break; default: type = Sensor.TYPE_ACCELEROMETER; }
            Sensor s = sm.getDefaultSensor(type);
            if (s == null) { final String k2 = kind; runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript("console.warn('[Nexo] sensor " + k2 + " nao existe neste aparelho')", null); } }); return; }
            SensorEventListener l = new SensorEventListener() {
                long last = 0;
                public void onSensorChanged(SensorEvent e) { long now = System.currentTimeMillis(); if (now - last < 1000 / Math.max(1, hz)) return; last = now;
                    final String val = e.values.length >= 3 && e.sensor.getType() != Sensor.TYPE_LIGHT && e.sensor.getType() != Sensor.TYPE_PROXIMITY && e.sensor.getType() != Sensor.TYPE_PRESSURE && e.sensor.getType() != Sensor.TYPE_AMBIENT_TEMPERATURE && e.sensor.getType() != Sensor.TYPE_RELATIVE_HUMIDITY
                        ? "{x:" + e.values[0] + ",y:" + e.values[1] + ",z:" + e.values[2] + "}" : String.valueOf(e.values[0]);
                    runOnUiThread(new Runnable() { public void run() { web.evaluateJavascript("window.__nexoSensor&&__nexoSensor['" + id + "']&&__nexoSensor['" + id + "'](" + val + ")", null); } }); }
                public void onAccuracyChanged(Sensor s, int a) { }
            };
            sensors.put(id, l); sm.registerListener(l, s, SensorManager.SENSOR_DELAY_GAME);
        }
        @JavascriptInterface public void stopSensor(String id) { SensorEventListener l = sensors.remove(id); if (l != null) ((SensorManager) getSystemService(Context.SENSOR_SERVICE)).unregisterListener(l); }
        @JavascriptInterface public void keepAwake(final boolean on) { runOnUiThread(new Runnable() { public void run() { if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } }); }
        @JavascriptInterface public void exit() { runOnUiThread(new Runnable() { public void run() { finish(); } }); }
    }
}
"#;

const IOS_SWIFT: &str = r#"// Gerado pelo Nexo Editor: WKWebView em tela cheia servindo o jogo (pasta www) pelo esquema app://
import UIKit
import WebKit
import UniformTypeIdentifiers

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ app: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds); window?.rootViewController = GameController(); window?.makeKeyAndVisible()
        UIApplication.shared.isIdleTimerDisabled = __AWAKE__
        return true
    }
}

final class Assets: NSObject, WKURLSchemeHandler {
    func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
        guard let url = t.request.url, let base = Bundle.main.url(forResource: "www", withExtension: nil) else { return }
        var p = url.path; if p.isEmpty || p == "/" { p = "/index.html" }
        let f = base.appendingPathComponent(String(p.dropFirst()))
        guard let d = try? Data(contentsOf: f) else { t.didFailWithError(NSError(domain: "nexo", code: 404)); return }
        let mime = UTType(filenameExtension: f.pathExtension)?.preferredMIMEType ?? (f.pathExtension == "js" ? "text/javascript" : "application/octet-stream")
        t.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": mime, "Access-Control-Allow-Origin": "*"])!)
        t.didReceive(d); t.didFinish()
    }
    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {}
}

final class Bridge: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        if m.name == "vibrate" { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
    }
}

class GameController: UIViewController {
    var web: WKWebView!
    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override func loadView() {
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(Assets(), forURLScheme: "app")
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.userContentController.add(Bridge(), name: "vibrate")
        cfg.userContentController.addUserScript(WKUserScript(source: "window.NexoNative={quality:()=>__QUALITY__,vibrate:()=>webkit.messageHandlers.vibrate.postMessage(1)};", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: cfg)
        web.scrollView.isScrollEnabled = false; web.scrollView.contentInsetAdjustmentBehavior = .never; web.isOpaque = false; web.backgroundColor = .black
        view = web
        web.load(URLRequest(url: URL(string: "app://jogo/index.html")!))
    }
}
"#;

/// ícone padrão do app (vetor): quadrado escuro arredondado com um "N" âmbar
const DEFAULT_ICON: &str = r##"<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
  <path android:fillColor="#FF11151C" android:pathData="M24,6h60a18,18 0 0 1 18,18v60a18,18 0 0 1 -18,18h-60a18,18 0 0 1 -18,-18v-60a18,18 0 0 1 18,-18z"/>
  <path android:fillColor="#FFFFB057" android:pathData="M32,78V30h10l24,31V30h10v48H66L42,47v31z"/>
</vector>
"##;

/// script clássico (roda mesmo se os módulos falharem): mostra o erro na tela em vez de tela preta
const BOOT_GUARD: &str = r#"<script id="nexo-boot">(function(){var N=window.NexoNative,shown=false;
function show(m){if(window.game&&window.game.ready)return;if(shown)return;shown=true;
 try{if(N&&N.status){N.status(String(m),true);return;}}catch(e){}
 var d=document.getElementById('nexo-boot-err')||document.createElement('div');d.id='nexo-boot-err';d.style.cssText='position:fixed;inset:0;z-index:99999;background:#0b0d12;color:#ffd7d7;font:14px/1.5 monospace;padding:18px;white-space:pre-wrap;overflow:auto';d.textContent='O jogo não abriu:\n\n'+m+'\n\nAparelho: '+navigator.userAgent;(document.body||document.documentElement).appendChild(d);}
window.__nexoBootFail=show;
if(!(window.HTMLScriptElement&&HTMLScriptElement.supports&&HTMLScriptElement.supports('importmap')))show('Este WebView é antigo demais (sem import maps). Atualize "Android System WebView" e "Chrome" na Play Store.');
window.addEventListener('error',function(e){if(e&&e.target&&e.target!==window){if(e.target.tagName==='SCRIPT')show('não carregou: '+e.target.src);return;}show((e.message||e)+(e.filename?'\n'+e.filename+':'+e.lineno:''));},true);
window.addEventListener('unhandledrejection',function(e){show('promessa: '+((e.reason&&(e.reason.stack||e.reason.message))||e.reason));});
window.__nexoStage=window.__nexoStage||'carregando os módulos (three.js + nexo)';
function beat(){try{if(N&&N.beat)N.beat(String(window.__nexoStage||''));}catch(e){}}beat();var iv=setInterval(function(){beat();if(window.game&&window.game.ready&&window.__nexoReadySent)clearInterval(iv);},1500);})();</script>"#;
