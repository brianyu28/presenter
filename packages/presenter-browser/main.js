const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  Menu,
  MenuItem,
  session,
} = require("electron");
const prompt = require("electron-prompt");

// An address can be given by opening the app with one, like `vite --open` does
let address = process.argv.find(isLocalAddress) ?? "http://localhost:8080";
let window = null;

/**
 * Only presentations running on this computer can be opened, since pages in this app are allowed to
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

function openWindow() {
  if (window === null) {
    window = new BrowserWindow({
      width: 1280,
      height: 720,
      frame: false,
    });
    window.on("closed", () => {
      window = null;
    });

    // If the presentation isn't running yet, show a page that waits for it
    window.webContents.on("did-fail-load", (_event, _code, description, url, isMainFrame) => {
      if (isMainFrame && description === "ERR_CONNECTION_REFUSED") {
        window.loadFile("waiting.html", { query: { address: url } });
      }
    });
  }
  // Failures are handled by the listener above
  window.loadURL(address).catch(() => {});
}

async function changePort() {
  const port = await prompt(
    {
      label: "Show the presentation running on port:",
      value: new URL(address).port,
      inputAttrs: { type: "number", min: 1, max: 65535, required: true },
    },
    window,
  );
  if (port !== null) {
    address = `http://localhost:${port}`;
    openWindow();
  }
}

// On macOS, addresses are given using this event, which can happen before the app is ready
app.on("open-url", (event, url) => {
  event.preventDefault();
  if (isLocalAddress(url)) {
    address = url;
    if (app.isReady()) {
      openWindow();
    }
  }
});

app.whenReady().then(() => {
  // Set up menu items.
  const menu = Menu.getApplicationMenu();
  const fileMenu = menu.items.find((item) => item.label === "File");
  if (fileMenu) {
    fileMenu.submenu.insert(
      0,
      new MenuItem({
        label: "Change Port…",
        accelerator: "Shift+CmdOrCtrl+P",
        click: changePort,
      }),
    );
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

  openWindow();
});
