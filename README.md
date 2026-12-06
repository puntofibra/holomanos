# HOLOMANOS 🖐️

Hologramas 3D que se controlan con las manos delante de la cámara.
Demo: https://puntofibra.github.io/holomanos/

| Gesto | Acción |
|---|---|
| 🤏 Pellizcar | Agarrar un holograma y moverlo (acercar o alejar la mano = profundidad) |
| 🚀 Soltar en movimiento | Lanzarlo (rebota en los bordes) |
| 👐 Pellizcar con las dos manos | Escalar y girar |
| ✋ Mano abierta por encima | Hacerlo girar |
| ✊ Puño encima | Explota y se reconstruye |
| ☝️ Solo el índice | Dibujar con luz en el aire |
| 🙌 Juntar las dos manos abiertas | Crear un holograma nuevo |

---

## Motor `manos.js` (reutilizable en cualquier web)

Se encarga de la cámara, la detección de manos con IA (MediaPipe, en el propio dispositivo) y los gestos.
No depende de Three.js: sirve para juegos, menús, presentaciones, etc.

### Uso mínimo

```html
<script type="module">
import { Manos } from 'https://puntofibra.github.io/holomanos/manos.js';

const manos = new Manos();               // opciones abajo
await manos.iniciar(txt => console.log(txt)); // pide la cámara (necesita un clic del usuario antes)

manos.on('pinzaInicio', m => console.log('pellizco en', m.pinzaPx));
manos.on('punoInicio',  m => console.log('puño'));

function bucle() {
  manos.actualizar();          // llamar una vez por fotograma
  // manos.manos -> array con las manos de este fotograma
  requestAnimationFrame(bucle);
}
bucle();
</script>
```

### Opciones de `new Manos({...})`

| Opción | Por defecto | Qué hace |
|---|---|---|
| `maxManos` | 2 | Número de manos a detectar |
| `espejo` | true | Imagen en espejo (cámara frontal) |
| `raton` | true | El ratón o el dedo en pantalla funciona como una mano más (arrastrar = pinza, Shift = apuntar, doble clic = puño) |
| `suavizado` | 0.55 | Suavizado de los puntos (0 nada, 1 máximo) |
| `ancho`, `alto` | ventana | Tamaño del área donde se dibuja |
| `video` | — | Un `<video>` propio si quieres mostrar la cámara |

### Eventos

`listo`, `manoEntra`, `manoSale`, `pinzaInicio`, `pinzaMueve`, `pinzaFin`, `punoInicio`, `punoFin`,
`apuntarInicio`, `apuntarFin`, `abiertaInicio`, `abiertaFin`, `juntarManos`, `fotograma`.

### Cada mano (`m`) tiene

| Propiedad | Descripción |
|---|---|
| `id`, `lado` | `'Left'`, `'Right'` o `'raton'` |
| `puntos` | Los 21 puntos de la mano en píxeles de pantalla `[x, y]` (null en el ratón) |
| `pinza`, `puno`, `apunta`, `abierta` | Gesto actual (true/false) |
| `pinzaPx`, `indicePx`, `centroPx` | Posición del pellizco, la punta del índice y el centro de la palma |
| `vel` | Velocidad de la palma en px/s |
| `palma` | Tamaño de la palma en px (más grande = más cerca de la cámara) |
| `profundidad` | Mientras pellizcas: >0 si acercas la mano, <0 si la alejas |
| `dedos` | `[índice, corazón, anular, meñique]` estirados |

### Ayudas

- `manos.dibujarEsqueleto(ctx)`: dibuja las manos en un canvas 2D con brillo neón.
- `Manos.gesto(m)`: nombre del gesto en español.
- `manos.detener()`: apaga la cámara.

> La cámara solo funciona en webs con **https** (GitHub Pages vale) y tras un clic del usuario.
