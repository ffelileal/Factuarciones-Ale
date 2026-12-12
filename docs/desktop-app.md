# Aplicación de escritorio

El proyecto usa Tauri 2 y React. La versión de Vercel es solamente la versión web.

## Requisitos para Windows

- Node.js
- Rust y Cargo: https://rustup.rs/
- Microsoft WebView2

Comprobar Rust:

```powershell
rustc --version
cargo --version
```

Instalar Tauri CLI desde la raíz del proyecto:

```powershell
npm install --save-dev @tauri-apps/cli
```

Ejecutar la aplicación de escritorio:

```powershell
npx tauri dev --config apps/desktop/src-tauri/tauri.conf.json
```

Generar el instalador:

```powershell
npm run build:desktop
npx tauri build --config apps/desktop/src-tauri/tauri.conf.json
```

Los instaladores quedan en `apps/desktop/src-tauri/target/release/bundle/`.

La aplicación busca la API en `http://127.0.0.1:4000` por defecto. Para usarla
en otra computadora, hay que publicar la API en una URL pública y configurar
`VITE_API_BASE_URL` antes de generar el instalador.
