const { app, BrowserWindow, WebContentsView } = require('electron');
const http = require('http');

// Disable GPU acceleration if requested or running in remote/CI environment
const disableGpu = process.env.ACCOUNT_MANAGER_DISABLE_GPU === '1';
if (disableGpu) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

// 1. Create a local deterministic HTTP server serving a realistic responsive webpage
const HTML_CONTENT = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Representative Test Page</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 16px; background: #0f172a; color: #f8fafc; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #334155; padding-bottom: 8px; margin-bottom: 12px; }
    h1 { font-size: 1.1rem; margin: 0; color: #38bdf8; }
    .card { background: #1e293b; border-radius: 8px; padding: 12px; margin-bottom: 12px; border: 1px solid #334155; }
    input { width: 100%; box-sizing: border-box; padding: 8px; background: #0f172a; border: 1px solid #475569; border-radius: 4px; color: #fff; margin-bottom: 8px; }
    button { background: #0284c7; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; }
    p { font-size: 0.85rem; line-height: 1.4; color: #94a3b8; }
  </style>
</head>
<body>
  <header>
    <h1>Account Workspace Pane</h1>
    <span>Live Session</span>
  </header>
  <div class="card">
    <label>Sample Form Field:</label>
    <input type="text" id="test-input" value="Active form field content..." />
    <button id="test-btn">Action Button</button>
  </div>
  <div class="card">
    <p>This is a representative responsive document simulating an interactive web portal. Responsive styles adapt naturally to narrow mobile portrait viewports (~360-430px) without UA spoofing.</p>
  </div>
</body>
</html>`;

function startLocalServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(HTML_CONTENT);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

function calculateGrid(containerWidth, itemCount) {
  const padding = 16;
  const gap = 16;
  const usableWidth = containerWidth - (padding * 2);
  const targetWidth = 360;
  let cols = Math.max(1, Math.floor((usableWidth + gap) / (targetWidth + gap)));
  if (cols > itemCount) cols = Math.max(1, itemCount);
  const paneWidth = Math.floor((usableWidth - ((cols - 1) * gap)) / cols);
  const paneHeight = Math.round(paneWidth * (16 / 9)); // Strict 9:16 portrait ratio
  return { cols, paneWidth, paneHeight, gap, padding };
}

async function runRuntimeValidation() {
  const { server, url } = await startLocalServer();
  console.log(`[Validation Server] Running on ${url}`);

  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
    }
  });

  const testCounts = [1, 4, 8, 12];
  const results = {};

  for (const count of testCounts) {
    console.log(`\n==================================================`);
    console.log(`MEASURING REAL ELECTRON RUNTIME: ${count} LIVE TAB(S)`);
    console.log(`==================================================`);

    const views = [];

    // Step 1: Create real WebContentsView instances
    for (let i = 0; i < count; i++) {
      const view = new WebContentsView({
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          partition: `persist:runtime_val_acc_${count}_${i}`,
        }
      });
      views.push(view);
    }

    // Step 2: Load pages into all WebContentsViews and wait for completion
    const loadPromises = views.map(view => {
      return new Promise((resolve) => {
        view.webContents.once('did-finish-load', resolve);
        view.webContents.loadURL(url);
      });
    });
    await Promise.all(loadPromises);

    // Step 3: Measure Multi View entry time (attaching views + calculating & applying bounds)
    const tEntryStart = performance.now();
    const layout = calculateGrid(1400, count);

    views.forEach((view, idx) => {
      win.contentView.addChildView(view);
      const col = idx % layout.cols;
      const row = Math.floor(idx / layout.cols);
      const x = layout.padding + col * (layout.paneWidth + layout.gap);
      const y = layout.padding + row * (layout.paneHeight + layout.gap);
      view.setBounds({ x, y, width: layout.paneWidth, height: layout.paneHeight });
      view.setVisible(true);
    });
    const tEntryEnd = performance.now();
    const entryLatencyMs = tEntryEnd - tEntryStart;

    // Step 4: Allow 1.5 seconds for Chromium processes, renderer layouts, and GPU to settle
    await new Promise(r => setTimeout(r, 1500));

    // Step 5: Capture REAL Process-Tree Metrics from Electron
    const metrics = app.getAppMetrics();
    let totalWorkingSetKB = 0;
    let totalPrivateKB = 0;
    let totalCpuPercent = 0;
    const processBreakdown = {};

    metrics.forEach(m => {
      totalWorkingSetKB += m.memory.workingSetSize;
      totalPrivateKB += (m.memory.privateBytes || m.memory.workingSetSize);
      totalCpuPercent += m.cpu.percentCPUUsage;
      const pType = m.type || 'Other';
      if (!processBreakdown[pType]) {
        processBreakdown[pType] = { count: 0, workingSetKB: 0 };
      }
      processBreakdown[pType].count++;
      processBreakdown[pType].workingSetKB += m.memory.workingSetSize;
    });

    const totalWorkingSetMB = Math.round((totalWorkingSetKB / 1024) * 10) / 10;
    const totalPrivateMB = Math.round((totalPrivateKB / 1024) * 10) / 10;
    const idleCpuPercent = Math.round(totalCpuPercent * 10) / 10;

    // Step 6: Measure Pane Focus Switch Latency
    const tFocus0 = performance.now();
    if (views.length > 1) {
      views[views.length - 1].webContents.focus();
    }
    const tFocus1 = performance.now();
    const focusSwitchLatencyMs = Math.round((tFocus1 - tFocus0) * 100) / 100;

    // Step 7: Measure Scroll / Bounds Update Latency (synchronizing all native views)
    const tScroll0 = performance.now();
    views.forEach((view, idx) => {
      const currentBounds = view.getBounds();
      view.setBounds({ ...currentBounds, y: currentBounds.y - 20 });
    });
    const tScroll1 = performance.now();
    const scrollUpdateLatencyMs = Math.round((tScroll1 - tScroll0) * 100) / 100;

    // Step 8: Measure Drag Reorder Latency (Hide -> Reorder -> Compute -> Apply Bounds -> Show)
    const tDrag0 = performance.now();
    // 8a. Drag Start: Temporarily hide native painting
    views.forEach(v => v.setVisible(false));
    // 8b. Reorder array
    const reorderedViews = [...views].reverse();
    // 8c. Drop: Recalculate bounds and show
    reorderedViews.forEach((view, idx) => {
      const col = idx % layout.cols;
      const row = Math.floor(idx / layout.cols);
      const x = layout.padding + col * (layout.paneWidth + layout.gap);
      const y = layout.padding + row * (layout.paneHeight + layout.gap);
      view.setBounds({ x, y, width: layout.paneWidth, height: layout.paneHeight });
      view.setVisible(true);
    });
    const tDrag1 = performance.now();
    const dragReorderLatencyMs = Math.round((tDrag1 - tDrag0) * 100) / 100;

    // Step 9: Measure Exit-to-Single Latency (Hide all other views, expand active view to full content bounds)
    const tExit0 = performance.now();
    for (let i = 1; i < views.length; i++) {
      views[i].setVisible(false);
      win.contentView.removeChildView(views[i]);
    }
    views[0].setBounds({ x: 0, y: 0, width: 1400, height: 900 });
    views[0].setVisible(true);
    const tExit1 = performance.now();
    const exitToSingleLatencyMs = Math.round((tExit1 - tExit0) * 100) / 100;

    // Cleanup active view
    win.contentView.removeChildView(views[0]);
    views.forEach(v => {
      try {
        if (!v.webContents.isDestroyed()) v.webContents.destroy();
      } catch {}
    });

    results[count] = {
      tabCount: count,
      processCount: metrics.length,
      workingSetRAM_MB: totalWorkingSetMB,
      privateBytesRAM_MB: totalPrivateMB,
      idleCPU_Percent: idleCpuPercent,
      timeFromClickUntilUsableMs: Math.round(entryLatencyMs * 10) / 10,
      focusSwitchLatencyMs,
      scrollUpdateLatencyMs,
      dragReorderLatencyMs,
      exitToSingleLatencyMs,
      processBreakdown,
    };

    console.log(`- Real Process Count: ${metrics.length}`);
    console.log(`- Process-Tree Working Set RAM: ${totalWorkingSetMB} MB`);
    console.log(`- Process-Tree Private Bytes: ${totalPrivateMB} MB`);
    console.log(`- Settled Idle CPU: ${idleCpuPercent}%`);
    console.log(`- Entry (Click-to-Usable) Latency: ${results[count].timeFromClickUntilUsableMs} ms`);
    console.log(`- Focus Switch Latency: ${focusSwitchLatencyMs} ms`);
    console.log(`- Scroll Update Latency (All Panes): ${scrollUpdateLatencyMs} ms`);
    console.log(`- Drag Reorder Latency (Full Cycle): ${dragReorderLatencyMs} ms`);
    console.log(`- Exit-to-Single Latency: ${exitToSingleLatencyMs} ms`);
  }

  server.close();
  win.destroy();

  console.log(`\n==================================================`);
  console.log(`FINAL MEASURED RUNTIME PERFORMANCE SUMMARY`);
  console.log(`==================================================`);
  console.log(JSON.stringify(results, null, 2));

  app.quit();
}

app.whenReady().then(runRuntimeValidation);
