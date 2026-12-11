# French tariff snapshots

Original data supplied by the user, checked against the manifest SHA-256 digests.

- APRR: 21,505 rows, February 2026.
- AREA: 955 rows, February 2026.
- Ministry station data: 1,266 rows, 2025 (multiple lanes and directions may belong to one station).

Tariff publisher: Pierlou Ramade, transcription of APRR/AREA PDFs; Licence Ouverte 2.0. https://www.data.gouv.fr/datasets/tarifs-autoroutes-aprr
Stations: Ministère de la Transition écologique; ODC Attribution License. https://www.data.gouv.fr/datasets/gares-de-peage-du-reseau-routier-national-concede

The build retrieves the exact original resources into the Pages artifact if not present in this folder, validating byte length and SHA-256 against the user-provided files. If the external resource changes, manually upload the originals using the filenames in manifest.json. No substituted or synthetic price data.
