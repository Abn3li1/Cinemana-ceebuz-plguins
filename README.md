# CinemaHome Cinemana plugins

Nuvio/CinemaHomeTV stream plugins: Cinemana and Cee (both answer only inside Iraq), plus StreamlyFun (key `vidrift`), VidBolt (empty slot), Cinezo, Cineruv, VixSrc, VidZee, Dulo, Bee (anime) and Bikiniflix. All run on the viewer's device.

Add this repository to the app:

```
https://raw.githubusercontent.com/Abn3li1/Cinemana-ceebuz-plguins/main/manifest.json
```

Edit `src/` (`template.js` for Cinemana/Cee, one file for each other plugin; `card.js` and `tssize.js` are shared), raise the version in `build.mjs`, then run `node build.mjs` to regenerate `providers/` and `manifest.json`.
