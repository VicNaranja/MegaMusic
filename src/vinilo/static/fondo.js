// Fondo: piezas de Tetris cayendo y apilandose hasta media pantalla.
//
// Es decoracion, asi que manda la discrecion: contorno de neon y relleno casi
// transparente, nunca bloques solidos que compitan con la cola. La colision es
// de verdad, celda a celda, porque un monton con piezas superpuestas se nota.
(() => {
  const lienzo = document.getElementById("fondo");
  if (!lienzo) return;
  const pincel = lienzo.getContext("2d", { alpha: true });

  const CELDA = 26;          // lado de cada cuadradito, en px
  const ALTURA_MONTON = 0.5; // hasta donde puede crecer, en alto de pantalla
  // Por segundo, no por fotograma: la ventana nativa refresca a la tasa real de
  // la pantalla, y en una de 120 Hz las piezas caian al doble de velocidad.
  const CAIDA = 145;         // px por segundo
  const PAUSA = [220, 900];  // ms entre piezas, al azar

  // Los siete tetrominos de siempre, como coordenadas de celda.
  const PIEZAS = [
    { celdas: [[0,0],[1,0],[2,0],[3,0]], color: "#22d3ee" }, // I
    { celdas: [[0,0],[1,0],[0,1],[1,1]], color: "#fbbf24" }, // O
    { celdas: [[1,0],[0,1],[1,1],[2,1]], color: "#c084fc" }, // T
    { celdas: [[0,0],[0,1],[1,1],[2,1]], color: "#60a5fa" }, // J
    { celdas: [[2,0],[0,1],[1,1],[2,1]], color: "#fb923c" }, // L
    { celdas: [[1,0],[2,0],[0,1],[1,1]], color: "#4ade80" }, // S
    { celdas: [[0,0],[1,0],[1,1],[2,1]], color: "#f472b6" }, // Z
  ];

  const azar = (a, b) => a + Math.random() * (b - a);
  const alAzar = lista => lista[Math.floor(Math.random() * lista.length)];

  let columnas = 0, filas = 0, tope = 0;
  // La rejilla casi nunca cabe en un numero exacto de celdas. El sobrante se
  // manda arriba y a los lados, nunca abajo: si no, la ultima fila asoma por
  // debajo del borde y las piezas parecen hundidas.
  let margenX = 0, margenY = 0;
  let ocupadas = [];      // ocupadas[fila][columna] = color o null
  let cayendo = null;
  let siguiente = 0;
  let animando = true;
  let anterior = 0;

  function gira(celdas) {
    // Rotacion de 90 grados; el ancho y el alto se intercambian.
    const alto = Math.max(...celdas.map(c => c[1])) + 1;
    return celdas.map(([x, y]) => [alto - 1 - y, x]);
  }

  function dimensiona() {
    const escala = window.devicePixelRatio || 1;
    lienzo.width = Math.floor(window.innerWidth * escala);
    lienzo.height = Math.floor(window.innerHeight * escala);
    lienzo.style.width = window.innerWidth + "px";
    lienzo.style.height = window.innerHeight + "px";
    pincel.setTransform(escala, 0, 0, escala, 0, 0);

    columnas = Math.ceil(window.innerWidth / CELDA);
    filas = Math.ceil(window.innerHeight / CELDA);
    margenX = (window.innerWidth - columnas * CELDA) / 2;   // reparte a los lados
    margenY = window.innerHeight - filas * CELDA;           // pega el suelo abajo
    tope = Math.floor(filas * (1 - ALTURA_MONTON));
    ocupadas = Array.from({ length: filas }, () => Array(columnas).fill(null));
    cayendo = null;
    if (reducido()) rellena();  // sin animacion: el monton ya hecho
  }

  const reducido = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function nueva() {
    const base = alAzar(PIEZAS);
    let celdas = base.celdas;
    for (let i = Math.floor(azar(0, 4)); i > 0; i--) celdas = gira(celdas);
    const ancho = Math.max(...celdas.map(c => c[0])) + 1;
    return {
      celdas,
      color: base.color,
      columna: Math.floor(azar(0, Math.max(1, columnas - ancho + 1))),
      y: -Math.max(...celdas.map(c => c[1])) * CELDA - CELDA,
    };
  }

  function choca(pieza, fila) {
    return pieza.celdas.some(([x, y]) => {
      const f = fila + y, c = pieza.columna + x;
      if (f >= filas) return true;              // el suelo
      if (f < 0) return false;
      return ocupadas[f][c] !== null;           // otra pieza
    });
  }

  function posa(pieza, fila) {
    pieza.celdas.forEach(([x, y]) => {
      const f = fila + y, c = pieza.columna + x;
      if (f >= 0 && f < filas && c >= 0 && c < columnas) ocupadas[f][c] = pieza.color;
    });
  }

  function lleno() {
    // Deja de generar cuando el monton alcanza la altura marcada.
    return ocupadas[tope]?.some(celda => celda !== null);
  }

  function rellena() {
    // Version estatica para quien no quiere animaciones: se apila de golpe.
    for (let intento = 0; intento < 400 && !lleno(); intento++) {
      const pieza = nueva();
      let fila = 0;
      while (!choca(pieza, fila + 1)) fila++;
      posa(pieza, fila);
    }
    dibuja();
  }

  function cuadrado(x, y, color) {
    pincel.fillStyle = color;
    pincel.globalAlpha = 0.07;
    pincel.fillRect(x + 1, y + 1, CELDA - 2, CELDA - 2);
    pincel.globalAlpha = 0.32;
    pincel.strokeStyle = color;
    pincel.lineWidth = 1.5;
    pincel.strokeRect(x + 1.5, y + 1.5, CELDA - 3, CELDA - 3);
    pincel.globalAlpha = 1;
  }

  function dibuja() {
    pincel.clearRect(0, 0, window.innerWidth, window.innerHeight);

    // Resplandor bajo el monton: es de donde sale el aire ochentero, no de
    // adornos extra. Cian por un lado, magenta por el otro.
    //
    // Va en focos radiales y no en una banda: un fillRect desde la mitad
    // dejaba un canto recto cruzando la pantalla, que se veia muchisimo.
    const ancho = window.innerWidth, alto = window.innerHeight;
    const focos = [
      [ancho * 0.18, alto * 1.02, "34, 211, 238"],   // cian, a la izquierda
      [ancho * 0.85, alto * 0.98, "236, 72, 153"],   // magenta, a la derecha
      [ancho * 0.52, alto * 1.10, "168, 85, 247"],   // violeta, al centro
    ];
    for (const [x, y, rgb] of focos) {
      const radio = Math.max(ancho, alto) * 0.55;
      const foco = pincel.createRadialGradient(x, y, 0, x, y, radio);
      foco.addColorStop(0, `rgba(${rgb}, 0.10)`);
      foco.addColorStop(0.55, `rgba(${rgb}, 0.04)`);
      foco.addColorStop(1, `rgba(${rgb}, 0)`);   // muere en transparente
      pincel.fillStyle = foco;
      pincel.fillRect(0, 0, ancho, alto);
    }

    for (let f = 0; f < filas; f++) {
      for (let c = 0; c < columnas; c++) {
        if (ocupadas[f][c]) {
          cuadrado(c * CELDA + margenX, f * CELDA + margenY, ocupadas[f][c]);
        }
      }
    }
    if (cayendo) {
      cayendo.celdas.forEach(([x, y]) => cuadrado(
        (cayendo.columna + x) * CELDA + margenX,
        cayendo.y + y * CELDA + margenY,
        cayendo.color));
    }
  }

  function paso(ahora) {
    if (!animando) return;
    // Acotado: al volver de otra pestana el salto seria enorme y las piezas
    // atravesarian el monton de una sola vez.
    const lapso = Math.min((ahora - anterior) / 1000, 0.05);
    anterior = ahora;

    if (!cayendo && !lleno() && ahora >= siguiente) cayendo = nueva();

    if (cayendo) {
      cayendo.y += CAIDA * lapso;
      const fila = Math.round(cayendo.y / CELDA);
      if (choca(cayendo, fila + 1)) {
        posa(cayendo, fila);
        cayendo = null;
        siguiente = ahora + azar(...PAUSA);
      }
    }
    dibuja();
    requestAnimationFrame(paso);
  }

  // Con la pestana de fondo no tiene sentido gastar bateria dibujando.
  document.addEventListener("visibilitychange", () => {
    animando = !document.hidden && !reducido();
    if (animando) {
      anterior = performance.now();  // sin esto, el primer lapso seria gigante
      requestAnimationFrame(paso);
    }
  });

  let remolon;
  window.addEventListener("resize", () => {
    clearTimeout(remolon);
    remolon = setTimeout(dimensiona, 200);
  });

  dimensiona();
  if (!reducido()) {
    siguiente = anterior = performance.now();
    requestAnimationFrame(paso);
  } else {
    animando = false;
  }
})();
