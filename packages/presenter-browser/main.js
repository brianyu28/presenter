const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  Menu,
  MenuItem,
  session,
  shell,
} = require("electron");
const prompt = require("electron-prompt");

/** Where the editor's page is, on the server that `presenter edit` starts */
const EDITOR_PATH = "/__presenter-editor/";

/**
 * Presentations fill a window without a frame, while the editor has a title bar and menus like
 * any other app. Each kind has a window of its own, which shows the last address opened in it.
 */
const KINDS = {
  presentation: {
    name: "presentation",
    menuLabel: "Open Presentation…",
    accelerator: "Shift+CmdOrCtrl+P",
    defaultPort: 8080,
    getAddress: (port) => `http://localhost:${port}`,
    windowOptions: { width: 1280, height: 720, frame: false },
  },
  editor: {
    name: "editor",
    menuLabel: "Open Editor…",
    accelerator: "Shift+CmdOrCtrl+E",
    defaultPort: 8090,
    getAddress: (port) => `http://localhost:${port}${EDITOR_PATH}`,
    windowOptions: { width: 1440, height: 900 },
  },
};

const addresses = {
  presentation: KINDS.presentation.getAddress(KINDS.presentation.defaultPort),
  editor: KINDS.editor.getAddress(KINDS.editor.defaultPort),
};
const windows = { presentation: null, editor: null };

// An address can be given by opening the app with one, like `vite --open` does
const initialAddress = process.argv.find(isLocalAddress);
/** Which kind of page to show first, which is a presentation unless the app is given an address */
let initialKind = "presentation";
if (initialAddress !== undefined) {
  initialKind = getKind(initialAddress);
  addresses[initialKind] = initialAddress;
}

/**
 * Only pages running on this computer can be opened, since pages in this app are allowed to
 * capture the screen.
 */
function isLocalAddress(value) {
  const url = URL.parse(value);
  return (
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  );
}

function getKind(address) {
  return URL.parse(address)?.pathname.startsWith(EDITOR_PATH) ? "editor" : "presentation";
}

function openAddress(address) {
  const kind = getKind(address);
  addresses[kind] = address;
  openWindow(kind);
}

function openWindow(kind) {
  let window = windows[kind];
  if (window === null) {
    window = new BrowserWindow(KINDS[kind].windowOptions);
    windows[kind] = window;
    window.on("closed", () => {
      windows[kind] = null;
    });

    // If the page isn't running yet, show a page that waits for it
    window.webContents.on("did-fail-load", (_event, _code, description, url, isMainFrame) => {
      if (isMainFrame && description === "ERR_CONNECTION_REFUSED") {
        window.loadFile("waiting.html", { query: { address: url, kind } });
      }
    });

    if (kind === "editor") {
      // The editor's "Present" opens the presentation, which is shown the way it usually is
      window.webContents.setWindowOpenHandler(({ url }) => {
        if (isLocalAddress(url)) {
          openAddress(url);
        } else {
          openInBrowser(url);
        }
        return { action: "deny" };
      });
    }
  }
  // Failures are handled by the listener above
  window.loadURL(addresses[kind]).catch(() => {});
  window.show();
}

/** Opens a page in the usual browser, or an email address in the usual app for it. */
function openInBrowser(url) {
  if (["http:", "https:", "mailto:"].includes(URL.parse(url)?.protocol)) {
    shell.openExternal(url);
  }
}

async function askForPort(kind) {
  const { defaultPort, getAddress, name } = KINDS[kind];
  const port = await prompt(
    {
      title: KINDS[kind].menuLabel.replace("…", ""),
      label: `Open the ${name} running on port:`,
      value: URL.parse(addresses[kind])?.port || String(defaultPort),
      inputAttrs: { type: "number", min: 1, max: 65535, required: true },
    },
    BrowserWindow.getFocusedWindow() ?? undefined,
  );
  if (port !== null) {
    openAddress(getAddress(port));
  }
}

// On macOS, addresses are given using this event, which can happen before the app is ready
app.on("open-url", (event, url) => {
  event.preventDefault();
  if (isLocalAddress(url)) {
    if (app.isReady()) {
      openAddress(url);
    } else {
      initialKind = getKind(url);
      addresses[initialKind] = url;
    }
  }
});

// Presentations can open windows of their own, like the navigator, which starts out blank. Their links
// to other pages open in the usual browser.
app.on("web-contents-created", (_event, webContents) => {
  webContents.setWindowOpenHandler(({ url }) => {
    if (url === "" || url === "about:blank" || isLocalAddress(url)) {
      return { action: "allow" };
    }
    openInBrowser(url);
    return { action: "deny" };
  });
});

app.whenReady().then(() => {
  // Set up menu items.
  const menu = Menu.getApplicationMenu();
  const fileMenu = menu.items.find((item) => item.label === "File");
  if (fileMenu) {
    for (const [index, kind] of ["presentation", "editor"].entries()) {
      fileMenu.submenu.insert(
        index,
        new MenuItem({
          label: KINDS[kind].menuLabel,
          accelerator: KINDS[kind].accelerator,
          click: () => askForPort(kind),
        }),
      );
    }
  }
  Menu.setApplicationMenu(menu);

  /**
   * Set up the display media request handler.
   * This allows the Electron app to respond to requests for sharing screen:
   * https://www.electronjs.org/docs/latest/api/session#sessetdisplaymediarequesthandlerhandler-opts
   *
   * Required to enable correct behavior of the ScreenCapture object in Presenter.js.
   */
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      desktopCapturer.getSources({ types: ["window", "screen"] }).then((sources) => {
        // Grant access to the first source found.
        callback({ video: sources[0] });
      });
    },
    { useSystemPicker: true },
  );

  openWindow(initialKind);
});
