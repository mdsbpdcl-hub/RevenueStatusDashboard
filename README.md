# Revenue Collection Upload (browser version)

A web page that does the same job as the desktop app **Revenue Collection Report v1.5** for SBPDCL and NBPDCL:

1. Add the four daily reports together (Billing & Collection Monitoring report and Source-wise Collection report of each DISCOM, `.xlsx` or `.csv`). The page works out which file belongs to which DISCOM and which report it is. Changed numbers of fields, rows or columns are handled the same way as in the desktop app.
2. Pick the report date and press **Create Report with Dashboard Update** or **Create Report without Dashboard Update**.
3. The page checks the files, makes the Excel report (downloaded straight away) and, only for an update and only when no check has failed, asks for the upload password and sends the checked figures to the dashboard. The dashboard opens in a new tab after a successful update.

The files are read **inside the browser**. Nothing is sent anywhere until the upload password is entered. The password is not stored by the page, the code, the browser or the logs.

Page: **https://mdsbpdcl-hub.github.io/revenuestatusdashboard/** (after GitHub Pages is switched on, see `docs/SETUP.md`).

## What is where

| Path | What it is |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | The page (house style: Outfit font, light theme, Sky / Mint / Sunrise / Lavender colours) |
| `js/engine.js` | Reading, checks, figures, Excel report and upload data. A line-by-line port of the desktop app's rules, with no libraries |
| `config/column_mapping.ini` | Heading names accepted for each field (same file as the desktop app) |
| `config/app-config.json` | Link of the dashboard web app (ends with `/exec`) |
| `apps_script/` | Dashboard web app, **version 1.7** (`Code.gs` and `Dashboard.html`): v1.6 added the settings feed for this page, v1.7 adds monthly targets down to section level (Targets view) |
| `docs/SETUP.md` | One-time setup |
| `tests/` | Comparison tests against the desktop app, and a browser test against a stand-in of the web app |

Settings, the master list of offices, monthly targets and name aliases are **not** in this public repository. They are kept in four settings tabs of the dashboard's data file (`Config_Settings`, `Config_Master`, `Config_Targets`, `Config_Aliases`) and given to the page by the web app (`…/exec?api=config`). If a dashboard access code is switched on, the page asks for it before it reads them.

## Desktop app

The desktop app keeps working unchanged. Both send the same data to the same web app; the dashboard shows whichever upload was last for a date.
