# CorbettMap website

A plain website: no server, no database, no monthly cost. Trips, charging stops and rain are calculated in the visitor's browser. The first visit downloads about 14 MB; after that the roads stay on the device.

It contains no raw CORS files. *Centimetre positioning* shows one saved result per station.

## GitHub Pages
1. On github.com, create a **public** repository, for example `corbettmap`.
2. Choose **Add file → Upload files**, drag in everything **inside** this folder (not the folder itself), and commit.
3. Open **Settings → Pages**. Under *Branch* choose `main` and `/ (root)`, then **Save**.
4. After a minute or two the site is at `https://<your GitHub name>.github.io/corbettmap/`.

## Vercel
Import the same repository, choose the framework preset **Other**, leave the build command empty, and deploy.

## Try it on a computer
Opening index.html directly does not work. In this folder run `python -m http.server 8050 --bind 127.0.0.1`, then open http://localhost:8050

## Before making it public
- Everything in a public repository can be downloaded by anyone, including the charger list and the results made from CORS data. Check that both may be shared.
- Open-Meteo's free weather service and OpenStreetMap's map pictures are for light, non-commercial use.

To rebuild after changing the app: `python make_web.py <new folder>` in the main project.
