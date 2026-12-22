# NYC trip map (Dec 27–29)

A shared map for planning the trip. Anyone with the link can view, add, edit, delete and +1 pins, with no account needed.

- **Pins:** breakfast, lunch, dinner and places, each assigned to a day.
- **Search:** OpenStreetMap search finds places by name.
- **Data:** pins are stored in Firebase Firestore (free tier) and update live for everyone.

## Connect the database (about 10 minutes, once)

1. Go to https://console.firebase.google.com, click **Create a project**, name it (e.g. `nyc-trip`), and turn off Google Analytics.
2. In the left menu, open **Build → Firestore Database → Create database**. Pick location `nam5 (United States)` and start in **production mode**.
3. Open the **Rules** tab, replace everything with the contents of `firestore.rules`, and click **Publish**.
4. Go to **Project settings** (gear icon) → **Your apps** → the **</>** (Web) button. Register an app (no hosting needed) and copy the `firebaseConfig` values.
5. Paste those values into `config.js`.

Until `config.js` is filled in, the site runs in demo mode and pins are saved only in your own browser.

## Files

- `index.html`, `style.css`, `app.js`: the site
- `config.js`: your Firebase project's web config (not secret; access is controlled by the rules)
- `starters.js`: 17 starter ideas, offered once when the map is empty
- `firestore.rules`: database rules that allow only well-formed pins
