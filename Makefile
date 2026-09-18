# Atajos del proyecto. `make app` deja MegaMusic.app en dist/.
PY := .venv/bin/python
PYI := .venv/bin/pyinstaller

.PHONY: dev app icono limpiar

dev:            ## arranca el servidor en modo desarrollo
	$(PY) -m vinilo.api

icono:          ## regenera el icono a partir de empaquetado/icono.py
	$(PY) empaquetado/icono.py
	iconutil -c icns empaquetado/MegaMusic.iconset -o empaquetado/MegaMusic.icns

app: icono      ## construye y firma MegaMusic.app
	rm -rf build dist
	$(PYI) empaquetado/MegaMusic.spec --noconfirm --distpath dist --workpath build
	# La firma ad-hoc no es opcional en arm64: sin ella el sistema no lo lanza.
	codesign --force --deep --sign - dist/MegaMusic.app
	codesign --verify dist/MegaMusic.app
	@echo "listo: dist/MegaMusic.app ($$(du -sh dist/MegaMusic.app | cut -f1))"

limpiar:
	rm -rf build dist empaquetado/MegaMusic.iconset empaquetado/icono.png
