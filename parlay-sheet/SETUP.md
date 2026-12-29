# Connect the parlay sheet

One-time setup, on a computer, signed in to the Google account that should own the record.

1. Go to https://sheets.new and name the sheet "Zee Roo Parlays".
2. Open **Extensions > Apps Script**. Delete what's there, paste in all of [`Code.gs`](Code.gs), and click the save icon.
3. Set the league passcode: click the gear (**Project Settings**), scroll to **Script Properties**, and click **Add script property**. Property: `PASSCODE`. Value: the passcode you'll give the league. Don't reuse a real password. Click **Save script properties**.
4. Go back to the editor (`< >`), pick **setup** in the function menu at the top, and click **Run**. Google asks for permission. Because it's your own script, it shows "Google hasn't verified this app": choose **Advanced**, then **Go to (project name)**, then **Allow**.
5. Click **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**. Set **Execute as: Me** and **Who has access: Anyone**. Click **Deploy**.
6. Copy the **Web app URL** (it ends in `/exec`) and put it in `parlay.apiUrl` in `config.js`.

The URL is fine to be public: anyone can read parlays with it, but saving needs the passcode.

- **Change the passcode:** edit `PASSCODE` in Script Properties. It takes effect right away.
- **Change the code later:** use **Deploy > Manage deployments > Edit > New version**, which keeps the same URL.
- **Fix a mistake:** re-enter it on the site. The `Log` tab keeps every earlier version.
