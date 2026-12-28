# WebSource Inspector

A Windows desktop browser built with Electron/Chromium. It includes a website viewer and tools for inspecting the live DOM, captured CSS/JavaScript responses, network requests, and downloadable image/font resources.

## Requirements

- Windows 10 or Windows 11
- Node.js 20.0 or later (LTS recommended)
- Internet connection for installing dependencies and visiting websites

## Run the application

1. Install Node.js from https://nodejs.org/
2. Extract this ZIP file.
3. Open the extracted `websource-inspector` folder.
4. In File Explorer, click the address bar, type `cmd`, and press Enter.
5. Run:

   ```bash
   npm install
   npm start
   ```

The WebSource Inspector desktop window should open.

## Build a Windows installer

After the app runs successfully:

```bash
npm run dist
```

The installer will be created in the `release` folder.

## How to use

1. Enter a website address and click **Go**.
2. Wait for the page to load.
3. Choose HTML, CSS, JS, Network, or Assets.
4. Use **Refresh** or leave **Live** enabled to refresh the inspected snapshot every three seconds.
5. Use **Copy** to copy the current inspector text.
6. Use **Download All** to choose an export folder.

## What is captured

- HTML: the current rendered DOM (`document.documentElement.outerHTML`), not the original server response.
- CSS and JavaScript: inline code plus response bodies that Chromium makes available through the DevTools Protocol.
- Network: request URL, method, resource type, response status, and MIME type.
- Images/fonts: resources with response bodies available for export.

## Limitations and responsible use

- This app cannot retrieve server-side source code, backend routes, databases, private APIs, or source files that the browser never receives.
- Minified or bundled scripts may not match the original source. Source maps are not automatically reconstructed.
- Some response bodies may be unavailable due to browser cache, service workers, cross-origin restrictions, streaming, large files, or Chromium buffer limits.
- The export currently saves captured resource files into type-based folders. It does not rewrite HTML/CSS references into a fully self-contained offline website.
- Use this tool only on websites you own or are authorized to inspect. Respect copyright, terms of service, privacy, and access controls.

## Security notes

The inspected website runs in a Chromium webview with Node integration disabled, context isolation enabled, sandboxing enabled, and web security enabled. Do not weaken these settings for convenience.
"# clgAdi" 
# clgAdi
# clgAdi
