# OpenFit privacy policy

Last updated: 2026-12-22

This policy covers OpenFit: the server and desktop app on your computer, and the phone web app that
connects to it.

**In short:** OpenFit is self-hosted. Your fitness and health data is stored on your own computer, with
copies on the devices you use it from. The OpenFit project runs no servers that receive it, has no
accounts, and adds no ads, analytics or tracking. OpenFit does contact a few outside services, for
example to look up a barcode. They are all listed below.

## What OpenFit stores on your computer

Everything is in the OpenFit folder you chose at setup (on Windows, `OpenFit` in your user folder by
default), mostly in one SQLite database, `prisma/openfit.db`:

| Data | Details |
|---|---|
| Workouts | Exercises, sets, reps, weights, effort ratings, notes, and programs you build |
| Nutrition | Foods, amounts, calories, macros, meals and barcodes, plus a cache of products you looked up |
| Body weight | Weigh-ins and your goal weight |
| Profile and settings | Optional sex, birth year, height and activity level; goals, units and coach instructions |
| Apple Health data | Only if you set up the Shortcut: daily steps and active calories, and weight (saved as a weigh-in) |
| AI coach | Your chat, daily notes and progress reports |
| Device tokens | For the Apple Health Shortcut: a name, when it was made and last used, and a SHA-256 hash. The token itself is shown once and not stored |

Your passcode and connection settings are in the `.env` file in the same folder, as plain text. The keys
for the HTTPS certificate are in `certs`, with a copy of the certificate authority in
`%LOCALAPPDATA%\OpenFit\certificate-authority` on Windows.

The database is not encrypted by OpenFit. Anyone who can read your files on that computer can read it, so
use your system's account password and disk encryption. Without a passcode, anyone on your network can
open OpenFit.

### Food photos

A photo you take to log a meal is shrunk on your phone, sent to your OpenFit computer and passed to the AI
model. OpenFit doesn't save the photo; only the foods you choose to add are saved. If you photograph a
barcode, the photo is read on the phone and isn't sent anywhere.

## What is kept on your phone

So that it works without a signal, the phone web app keeps these in your browser's storage:

- **Copies of screens and data you've opened**, including health data shown on them, for up to 30 days.
  They are refreshed when the phone can reach your computer.
- **Entries waiting to be sent.** Food, sets and weigh-ins stay on the phone until your computer accepts
  them, or until you discard them.
- **A sign-in cookie**, for up to one year, and a few display preferences.

**Signing out removes the sign-in cookie, but not the saved copies or waiting entries.** To remove those,
delete OpenFit from your Home Screen and clear its website data in your browser's settings.

Any other browser you open OpenFit in, and the desktop app, can keep the same kind of data.

## What leaves your computer

OpenFit doesn't send your workouts, weight, food log, Apple Health data or food photos to the OpenFit
project or to the services in this table. As with any internet connection, each service sees your IP
address.

| Service | When | What is sent |
|---|---|---|
| [Open Food Facts](https://world.openfoodfacts.org/privacy) | You look up a barcode that isn't saved from the last 30 days | The barcode and the app's name, from your computer. If the product has a photo, the device showing it loads the photo directly from the address Open Food Facts gives |
| GitHub | You switch on the Pro training module, or view one of its exercise photos for the first time | A request for the exercise list or that photo |
| Ollama | Setup installs it, or you download an AI model | The name of the model |
| Microsoft (winget), Node.js, npm and Prisma | Setup or an update installs the software OpenFit needs | Requests for those packages |
| Vercel | OpenFit is built on your computer during Setup or an update | Next.js, the framework OpenFit is built with, [collects anonymous usage data](https://nextjs.org/telemetry) unless turned off. To turn it off, set the environment variable `NEXT_TELEMETRY_DISABLED=1` before running Setup |

### The AI coach

The coach uses [Ollama](https://ollama.com). By default Ollama runs on the same computer, so your questions,
food photos and the health data the coach uses stay there. If you enter the address of another computer, or
choose a model that Ollama runs in the cloud, that data is sent to that computer or service, and its
privacy terms apply.

### Using OpenFit away from home

If you choose Tailscale, WireGuard, ZeroTier, NetBird or another VPN, traffic between your phone and
computer goes through it. That provider's privacy terms apply to your account and connection data.

### Apple Health

OpenFit can't read Apple Health by itself. An iPhone Shortcut that you create sends the values you pick
straight to your OpenFit computer. You can stop it at any time by revoking its token in
**Settings → Apple Health**.

## How long data is kept, and how to delete it

OpenFit keeps your data until you delete it. Nothing in the database expires automatically.

- **In the app** you can delete workouts, sets, food entries, weigh-ins, programs you built, your coach chat
  and device tokens.
- **Daily steps and active calories, coach notes and reports, and saved products** can't be deleted one by
  one in the app. Deleting the database removes them.
- **To delete everything on your computer,** quit OpenFit and delete the OpenFit folder. On Windows, also
  delete `%LOCALAPPDATA%\OpenFit` and the desktop app's own data in `%APPDATA%` (a folder named `OpenFit` or
  `openfit-desktop`).
- **Uninstalling the desktop app does not delete your data.** The OpenFit folder is left in place on purpose.
- **On your phone,** clear the saved data as described above. If you installed OpenFit's certificate, remove
  it in Settings → General → VPN & Device Management.
- **Backups you exported** are ordinary, unencrypted files. Delete them wherever you saved them.

## Getting a copy of your data

**Settings → Export backup** downloads a JSON file with your settings, exercises, workouts, weigh-ins, food
log, saved products and coach chat. It doesn't include Apple Health steps and active calories, coach notes
and reports, programs you built, or device tokens. Those are in `prisma/openfit.db`, which you can copy.

## Changes and questions

Changes to this policy are published in this file, and its
[history](https://github.com/Vitzso/open-fit/commits/main/PRIVACY.md) shows every version. For questions,
[open an issue](https://github.com/Vitzso/open-fit/issues). Issues are public, so please don't include
health data in them.
