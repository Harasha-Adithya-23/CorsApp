# References and declarations

Licence notes were checked on 26 December 2026. "To confirm" means the terms were not found or sources disagree.

## Data
| Data | Used for | Terms |
|---|---|---|
| Survey of India CORS data, 1-31 July 2026 | Positions, water vapour | Supplied for the hackathon. A sample of one morning is in the package; use it only as the hackathon rules allow |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Roads, places, border, background map | ODbL 1.0, "© OpenStreetMap contributors" |
| [Overture Maps Places](https://docs.overturemaps.org/attribution/), release 2026-12-16 | Shops, businesses, landmarks and colony names in the search box | CDLA-Permissive-2.0 for most sources, Apache 2.0 for Foursquare. Credit: Overture Maps Foundation, Meta, Microsoft, Foursquare, AllThePlaces and others |
| Public list `EV_PCS_Data_29277`, repaired by [india-ev-charger-map](https://github.com/anandparwatikar/india-ev-charger-map) | Charging stations | **To confirm:** the repository has no licence file |
| [Open Charge Map](https://openchargemap.org) | Charging stations (14 records near the state) | [CC BY 4.0 for user-submitted data](https://beta.openchargemap.org/about/terms); imported records keep their provider's terms |
| [Char Dham charging report](https://www.kedarnathblog.com/news/char-dham-yatra-route-echarging-stations) | Names of 17 towns with chargers | Facts only, credited; positions are approximate |
| Terrain Tiles on AWS (SRTM and others) | Road heights | Open data, credit the sources |
| [Open-Meteo](https://open-meteo.com/en/terms) | Weather forecasts | Data CC BY 4.0; the free service is for non-commercial use only |
| ERA5, Copernicus Climate Change Service, through Open-Meteo | Rainfall reference | Copernicus licence, credit required |
| IGS final orbits, clocks and antenna file | Station coordinates, water vapour | Open data, credit the IGS |

## Software
| Software | Used for | Terms |
|---|---|---|
| [RTKLIB demo5 / EX 2.5.1](https://github.com/rtklibexplorer/RTKLIB) | GNSS solutions (`rnx2rtkp.exe`, included) | Original RTKLIB: BSD 2-clause with two extra clauses. **To confirm** for this version in its `license.txt` |
| CRX2RNX, Y. Hatanaka, Geospatial Information Authority of Japan | Unpacking RINEX (`crx2rnx.exe`, included) | GSI terms; cite Hatanaka (2008), Bulletin of the GSI, vol. 55 |
| FastAPI, Uvicorn, Pydantic, NumPy, Numba, pandas, PyArrow, SciPy, scikit-learn, joblib, Shapely, pyosmium | Server and models | Open source, see each project |
| Android SDK build-tools and platform 36, Eclipse Temurin JDK 17 | Building the Android app (not included) | Android SDK licence; GPL 2 with Classpath Exception |
| Leaflet 1.x | Map display (included) | BSD 2-clause |

## Use of AI
- **In the product:** gradient-boosted tree models (scikit-learn) combine position solutions and forecast rain.
- **In development:** code, tests and documents were written with the help of Claude (Anthropic).

## Declared by the team
Add team names, and any statement the organisers require, here.
