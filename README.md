# MegaMusic

App de escritorio para macOS que busca música, la baja de YouTube como **MP3 a 320 kbps** con los tags bien puestos (artista, álbum, pista, año, género y carátula) y la deja lista para importar en la app Música.

Buscas una lista o un disco por su nombre, eliges qué canciones quieres y MegaMusic encuentra el vídeo que corresponde a cada una. Los metadatos salen del catálogo de Deezer, no del título del vídeo, así que el resultado se ve en Música igual que un disco comprado.

![Abrir un disco y bajar sus canciones](docs/capturas/disco.jpg)

## Qué hace

- **Buscar por listas, discos o en YouTube.** Escribes «verano» y salen las listas públicas que coinciden; escribes el nombre de un disco y salen sus ediciones. También puedes buscar directamente en YouTube o pegar la URL de un vídeo o de una lista.
- **Elegir antes de descargar.** Nada se baja hasta que pulsas *Descargar* en una canción o *Descargar todo*.
- **Acertar con el vídeo.** Para cada canción de catálogo busca en YouTube y descarta directos, versiones, karaokes, remixes y vídeos de una hora; se queda con el que dura lo mismo que la pista original (±8 s).
- **Tags ID3v2.4 completos**, con la carátula del disco a 600×600.
- **Corregir tags** de una canción, o de varias a la vez (los campos que dejes en blanco no se tocan).
- **Escuchar el MP3**, abrirlo en el Finder o mandarlo a la papelera desde la propia cola.
- **Mover a Música**: deja los ficheros en la carpeta *Añadir automáticamente a Música* y la app los importa sola.
- **La cola se conserva** al cerrar y volver a abrir la app.

### Modo Live

La app se abre en Live, un reproductor a tres columnas (o a una, como en el móvil, si estrechas la ventana): pulsas una canción y suena en streaming, sin guardarla en disco. La pantalla de descargas está en *Ajustes* (el engranaje), y con *Live* vuelves; la música sigue sonando al cambiar de una a otra.

- **Buscar** canciones, discos, listas o vídeos de YouTube, y también por **género, época o ambiente** («flamenco», «años 80», «para correr»): junta las listas públicas de ese tema y pone primero las canciones en las que coinciden.
- **La cola sigue ahí** al cerrar y volver a abrir la app, parada y por donde ibas.
- **Ver el vídeo** de lo que suena. En el Mac sale en la cola, debajo de su nombre, y con doble clic llena la app; en el iPhone ocupa el sitio de la carátula y llena la pantalla de pie (recortado) o tumbado (entero). La imagen va aparte y muda: abrirla o cerrarla no corta el sonido. En el iPhone y en la ventana estrecha, si se deja llena, las siguientes se abren ya así.
- **Enviar a la tele**: el botón de al lado del volumen busca los Chromecast de casa. Al elegir uno, el Mac se calla y la tele sigue por donde iba, con el vídeo si lo hay (o la carátula, si no). La cola, la pausa, los saltos, la velocidad y el volumen se manejan desde la app. En el mismo menú se elige la calidad del vídeo: 480p, 720p o 1080p; si un vídeo no llega o la tele no puede con él, baja sola. Al elegir *Este Mac*, el sonido vuelve por el mismo sitio. MegaMusic tiene que seguir abierta, aunque sea escondida.
- **Radios** de YouTube y de Deezer a partir de una canción o un artista. La de Deezer mezcla más artistas; la de YouTube repite más el mismo.
- **Más recientes:** los vídeos de YouTube, del más nuevo al más viejo. Cada uno enseña cuándo se subió.
- **Vídeos largos** (más de 20 minutos), como si fueran un podcast: recuerdan por dónde vas, también entre el Mac y el iPhone, con −15 y +30 segundos y velocidad 1×, 1,25× o 1,5×. *Para escuchar* es la lista de los que guardas para luego.
- **Podcasts**: busca un programa por su nombre, escucha cualquier episodio y sigue los que te gusten; un punto en el buscador avisa cuando hay episodios nuevos. Suenan desde quien los publica y recuerdan por dónde vas, como los vídeos largos. Los exclusivos de Spotify no salen.
- **Canales** de YouTube: pulsa el nombre del canal en cualquier vídeo, o búscalo eligiendo *Canales* en el buscador, y verás sus vídeos del más nuevo al más viejo, con *Solo largos*. Sin Shorts ni directos.
- **Siguiendo** junta los podcasts y los canales que sigues, y dice cuáles traen algo nuevo.
- **Mis listas**: guarda canciones en tus propias listas, ordénalas y reprodúcelas. Se guarda la referencia, no el audio. Puedes juntarlas en **carpetas** (un artista con una lista por disco) arrastrándolas, verlas en tu orden o de la A a la Z, y buscar dentro de una con la lupa o ⌘F. Si metes una canción que ya está con otro vídeo, te avisa antes. En el móvil y con la ventana estrecha salen con la carátula en grande, a dos columnas, o en filas si lo prefieres.
- **Mis artistas**: una segunda sección para las listas de artistas, aparte de las demás. Pulsa el título *Mis listas* para pasar de una a otra; lo que creas se queda en la que estés viendo. Para cambiar una lista de sección, arrástrala hasta el título (en el iPhone, desde su ⋯).
- **Arrastrar canciones** a una lista (en el Mac, con la ventana ancha): desde una búsqueda se guardan; desde una lista tuya se copian. Para moverlas, suéltalas con ⇧ pulsada o dale a *Mover* en el aviso que sale después. Para seleccionar varias, ⇧ y clic las coge seguidas y ⌘ y clic, sueltas.
- **Buscar alternativa** (↻ en cada canción de tus listas, de momento en el Mac): busca otros vídeos de la misma canción, los escuchas ahí mismo y el que elijas ocupa su sitio. Sirve cuando no es la buena o la han borrado de YouTube. Si una canción pregunta «¿Es esta?», el ✓ de al lado la da por buena.
- **Tu disco, de respaldo**: las canciones que vinieron de la app Música recuerdan dónde está su archivo. Si YouTube falla o han quitado el vídeo, suena el tuyo, y las que no están en YouTube suenan siempre de ahí, sin vídeo y con su carátula («de tu disco»). Con ↻ también puedes elegir la tuya aunque haya vídeo. Hace falta tener conectado el disco de la música.
- **Añadir a Música** una canción (♪) o una lista entera: descarga el MP3 con sus tags y lo importa, todo de un clic. Las que ya has mandado quedan marcadas y avisa si vas a repetir.
- **Relacionadas**: canciones parecidas a la que suena, según el mix de YouTube. Con *Seguir con relacionadas* la cola no se acaba nunca.
- **La de tu disco**: el botón del disco, en el reproductor, hace que las canciones que vinieron de Música suenen de su archivo, con su carátula, y no de YouTube. Vale para todas hasta que se quite, en el Mac, en el móvil y en la tele; si el archivo no está, suena la de YouTube.
- **Aleatorio** (también en el móvil): baraja lo que queda por sonar sin cortar la canción puesta, y también las listas que se pongan después. Al quitarlo, la cola vuelve a su orden.
- **Mix**: con el botón de los dos círculos, en los mandos, cada canción entra mientras se apaga la anterior, en los 2 últimos segundos. Solo cuando suena en el Mac; los podcasts y los vídeos largos no se mezclan.
- El ancho de las columnas se cambia arrastrando los separadores, y el tamaño de la letra con Control (o Cmd) y `+`, `-` o `0`.

### En el iPhone, por la wifi de casa

En los Ajustes (el engranaje de arriba a la izquierda), *Conectar móvil* enseña un QR. Al escanearlo, el iPhone abre una versión de Live hecha para el móvil, que se puede añadir a la pantalla de inicio como una app más. No hace falta la App Store ni licencia de desarrollador.

- El Mac hace de servidor: tiene que estar encendido, con MegaMusic abierta y en la misma wifi. Mientras el móvil escucha, no se duerme solo.
- Las listas son las mismas en los dos sitios, y *A Música* la deja en la biblioteca del Mac.
- **A la tele desde el móvil**: con el botón de la tele, en el reproductor, lo que suena pasa a un Chromecast de casa. La cola la lleva el Mac, así que sigue aunque bloquees el iPhone; al volver a abrirlo es el mando.
- El acceso viene apagado. Va en un servidor aparte (puerto 8770) que solo sabe buscar, sonar, llevar las listas y mandar a Música: no llega a tus ficheros ni a los ajustes. Cada móvil tiene su llave y se puede desconectar desde el mismo panel.
- **Fuera de casa**: con [Tailscale](https://tailscale.com) en el Mac y en el móvil, con la misma cuenta, el botón *También fuera de casa* da un QR que vale en los dos sitios. El tráfico va cifrado y solo entran tus dispositivos.
- Por la wifi la conexión no va cifrada, así que es para la de casa. No abras ese puerto en el router.

## Capturas

| Buscar listas | Buscar en YouTube |
|---|---|
| ![Resultados de buscar listas](docs/capturas/listas.jpg) | ![Resultados de buscar en YouTube](docs/capturas/youtube.jpg) |

| Editar los tags de una canción | Editar varias a la vez |
|---|---|
| ![Editor de tags](docs/capturas/tags.jpg) | ![Edición en bloque](docs/capturas/masivo.jpg) |

## Cómo funciona

Es un servidor local en Python (FastAPI) con una interfaz web sin frameworks (HTML, CSS y JavaScript). Empaquetado como `.app`, se abre en una ventana nativa (pywebview) en vez de en una pestaña del navegador.

| Pieza | Qué hace |
|---|---|
| [`deezer.py`](src/vinilo/deezer.py) | Busca listas y discos en la API pública de Deezer. Solo metadatos. |
| [`alternativas.py`](src/vinilo/alternativas.py) | Otros vídeos para una canción: los ordena por nombre, duración y si tienen imagen en movimiento. |
| [`buscador.py`](src/vinilo/buscador.py) | Encuentra en YouTube el vídeo que corresponde a una canción de catálogo. |
| [`resolver.py`](src/vinilo/resolver.py) | Convierte una URL de YouTube en la lista de vídeos que contiene, sin descargar nada. |
| [`downloader.py`](src/vinilo/downloader.py) | Descarga el audio y lo pasa a MP3 con yt-dlp y ffmpeg. |
| [`live.py`](src/vinilo/live.py) | Pasa el audio de YouTube al reproductor del modo Live, trozo a trozo. |
| [`movil.py`](src/vinilo/movil.py) | El acceso desde el iPhone: QR, llaves y las rutas que puede usar. |
| [`tele.py`](src/vinilo/tele.py) | El Chromecast: lo busca, le pasa lo que suena y cuenta por dónde va. |
| [`mando.py`](src/vinilo/mando.py) | La cola que el móvil envía a la tele: la lleva el Mac. |
| [`archivos.py`](src/vinilo/archivos.py) | Dónde está en el disco cada canción que vino de Música. |
| [`listas.py`](src/vinilo/listas.py) | Tus listas de Live y lo que ya has enviado a Música. |
| [`tagger.py`](src/vinilo/tagger.py) | Escribe los tags ID3 y la carátula con mutagen. |
| [`jobs.py`](src/vinilo/jobs.py) | La cola de descargas, una detrás de otra. |
| [`api.py`](src/vinilo/api.py) | API HTTP y WebSocket para la interfaz. |
| [`static/`](src/vinilo/static/) | La interfaz. |

Si algo falla al etiquetar, el MP3 se guarda igual: un problema con los metadatos nunca impide que la canción llegue al disco.

## Requisitos

- macOS en Apple Silicon (arm64).
- [uv](https://docs.astral.sh/uv/) para el entorno de Python (usa Python 3.12, que uv instala solo).
- `ffmpeg` para arm64 dentro de `vendor/`. No se incluye en el repositorio porque ocupa unos 100 MB.

### ffmpeg

Descarga el binario arm64 de [osxexperts.net](https://www.osxexperts.net/) y déjalo en `vendor/ffmpeg`:

```sh
mkdir -p vendor
# descomprime ahí el ffmpeg descargado
chmod +x vendor/ffmpeg
xattr -d com.apple.quarantine vendor/ffmpeg 2>/dev/null
vendor/ffmpeg -version
```

Ojo con los builds de evermeet.cx: son x86_64 y funcionan a través de Rosetta, más despacio.

## Uso

```sh
uv sync            # instala las dependencias en .venv
make dev           # arranca el servidor en modo desarrollo
```

`make dev` escucha en `http://127.0.0.1:8765`; ábrelo en el navegador.

También hay una línea de comandos para bajar una URL sin interfaz:

```sh
uv run vinilo "https://www.youtube.com/watch?v=..." --dest ~/Music/Bajadas
```

### Construir la app

```sh
make app
```

Deja `dist/MegaMusic.app`, ya firmada en local (ad hoc). Sin esa firma, macOS no abre la app en arm64. Como no está firmada con una cuenta de desarrollador, la primera vez hay que abrirla con clic derecho → *Abrir*.

## Notas

- Los ajustes y la cola se guardan en `~/Library/Application Support/MegaMusic/`.
- Las peticiones a YouTube van sin sesión: no se leen cookies del navegador. Por eso los *mixes* de YouTube no coinciden con los que ves estando conectado, y algunos vídeos oficiales con restricciones no se pueden bajar.
- Hay soporte para URLs de Spotify (listas, discos y canciones), pero necesita un *client id* y un *client secret* propios en `settings.json`, y Spotify ahora exige que la cuenta que creó esas credenciales sea Premium. Deezer cubre lo mismo sin pedir nada.

## Aviso

Proyecto personal, para uso privado. Descarga solo música que tengas derecho a descargar y respeta las condiciones de uso de YouTube.
