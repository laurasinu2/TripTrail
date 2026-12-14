# TripTrail PWA

Versión web/PWA de TripTrail. No necesita Android Studio ni Capacitor.

## Probar en VS Code
1. Abre esta carpeta completa en VS Code.
2. Usa la extensión Live Server y abre `index.html` con "Open with Live Server".
3. Alternativamente, con Python instalado, ejecuta `ABRIR_TRIPTRAIL.bat`.

## Publicar en GitHub Pages
Sube el contenido de esta carpeta a un repositorio y activa GitHub Pages desde Settings > Pages.

## Archivos principales
- `index.html`: estructura de la app.
- `app.js`: lógica, viajes, rutas, gastos, importación/exportación.
- `styles.css`: diseño responsive.
- `manifest.webmanifest`: configuración PWA.
- `sw.js`: caché/offline.
- `icon.svg`: icono.

## Datos
Los viajes se guardan localmente en IndexedDB. Los backups se exportan como `.trip.json` y se pueden volver a importar desde la app.


## Cuentas y viajes compartidos (Supabase)

1. Abre el [SQL Editor del proyecto](https://supabase.com/dashboard/project/bimewwdykigfuxrnimam/sql/new) y ejecuta `supabase/schema.sql` una sola vez. Este script crea tablas nuevas con prefijo `tt_`, funciones y políticas RLS; no modifica tablas anteriores. Si ya hay tablas `tt_`, revisa su esquema antes de ejecutarlo.
2. `supabase-config.js` contiene la URL y la clave **publicable** suministradas. Nunca añadas una clave secreta o `service_role` al frontend.
3. En Supabase Authentication > URL Configuration, configura la URL de tu aplicación publicada y las URLs de desarrollo permitidas para los emails de confirmación.
4. Sirve la carpeta mediante HTTP/HTTPS. Abre **Cuenta**, crea una cuenta, confirma el email e inicia sesión.
5. Al crear un viaje, o desde Ajustes > Viajeros, pulsa **+ Cuenta existente**. Introduce el email de la cuenta registrada (o su ID), el nombre y el porcentaje del reparto. Al guardar, el viaje queda compartido y tu cuenta es su admin.
6. Los participantes inician sesión y pulsan **Actualizar** para cargar los viajes compartidos. También puedes compartir primero un viaje local desde Cuenta > Compartir este viaje y añadir cuentas después en Viajeros.

**Si ya ejecutaste una versión anterior de `schema.sql`:** ejecuta solamente `supabase/add-account-participants.sql` en el SQL Editor, una vez, y recarga TripTrail. No vuelvas a ejecutar el esquema completo sobre las tablas existentes. La actualización añade funciones; no borra tablas ni viajes.

**Actualización de propuestas en la ruta y votos:** si las tablas ya existen, ejecuta `supabase/add-suggestion-votes.sql` una sola vez y recarga TripTrail. No ejecutes otra vez `schema.sql` sobre una instalación existente.

Las propuestas pendientes con día asignado se intercalan con las paradas confirmadas en Ruta y pueden mostrar conexiones provisionales discontinuas. Las ideas sin día se muestran en una sección aparte y en el mapa como marcadores aislados. El color se calcula a partir de la cuenta y es igual para todos los participantes. Toca una propuesta para ver su motivo y coste. Las conexiones discontinuas solo indican una propuesta; no cambian la ruta, las distancias ni los gastos antes de la aceptación.

Cada propuesta usa dos columnas: información y votos a la izquierda (80%), y dos botones de check y cruz apilados a la derecha (20%). Para los miembros, incluido quien propone la parada, estos botones registran o cambian su voto. Se muestra un avatar con check o cruz por cuenta; sin foto se usan iniciales. Los votos de los miembros no modifican el estado de la propuesta. Para el admin, los mismos botones toman la decisión final: el check acepta la parada en la ruta y la cruz descarta la propuesta. Las etiquetas accesibles y los tooltips explican la acción correspondiente. Una propuesta aceptada conserva el color de su autor y pasa a ser una parada normal; las descartadas desaparecen de la ruta. Los votos y decisiones se ven al pulsar Actualizar. Miembros administra exclusivamente el acceso; las propuestas se consultan en Ruta.

El admin edita el viaje, administra miembros y acepta/rechaza propuestas. Los miembros pueden proponer paradas con motivo y coste estimado; solo las aceptadas entran en la ruta. Todos pueden añadir gastos positivos; solo el admin puede modificarlos o eliminarlos. Las políticas de PostgreSQL aplican estos permisos aunque se invoque la API directamente.

En Viajeros puedes mantener personas sin cuenta o vincular cuentas existentes. Las cuentas vinculadas tienen acceso al viaje; quitarlas de Viajeros y guardar revoca ese acceso sin borrar sus gastos. Las personas nuevas empiezan con un 0% del reparto; el admin puede ajustar los porcentajes. Los emails se resuelven en el servidor con acceso limitado al admin, sin publicar un directorio de cuentas.

Los viajes compartidos requieren conexión y no se guardan en IndexedDB. Al cerrar sesión se retiran de la interfaz. Usa **Actualizar** para ver cambios de otros miembros. Los guardados del admin usan revisión para detectar cambios concurrentes; ante un conflicto, actualiza antes de volver a editar. Los adjuntos siguen disponibles únicamente en los viajes locales. Las copias/importaciones son viajes locales independientes; al exportar un viaje compartido, el archivo contiene los datos visibles del viaje.

### Comprobaciones

- Cliente: `node tests/accounts.cjs`.
- Formularios: instala temporalmente `linkedom@0.18.12` fuera del proyecto y ejecuta `node tests/participants.cjs <ruta-al-paquete-linkedom>`.
- Propuestas y mapa: `node tests/suggestions.cjs <ruta-al-paquete-linkedom>` usa el mismo DOM de prueba, sin navegador ni base de datos real.
- Sintaxis: `node --check app.js`, `node --check accounts.js`, `node --check route-suggestions.js`, `node --check sw.js`.
- Prueba de permisos en PostgreSQL aislado: instala temporalmente `@electric-sql/pglite@0.3.14` fuera de este repositorio y ejecuta `node tests/database.cjs <ruta-al-paquete-pglite>`. No usa ni modifica la base de datos real.
- Después de aplicar el esquema, prueba con dos cuentas: compartir, añadir miembro, proponer, aceptar/rechazar, añadir un gasto y comprobar que el miembro no puede editarlo/eliminarlo.


### Orden por día y hora

Las paradas confirmadas requieren una fecha válida; la hora es opcional. Las propuestas pueden guardarse sin fecha ni hora. La lista mezcla propuestas y paradas confirmadas en orden cronológico; al aceptar una propuesta se incorpora a la ruta en su posición correspondiente. El mapa y el recorrido usan el mismo orden para las paradas confirmadas. Las propuestas siguen sin contar para distancias ni gastos hasta que se acepten.

Las paradas antiguas sin horario completo se conservan al final, manteniendo su orden anterior. A igualdad de día y hora se conserva el orden existente. Cuando hay horarios, cambia la fecha/hora para reordenar: el orden manual y la optimización geométrica no sustituyen el horario. Si cambia la parada anterior de un tramo se descartan sus distancias manuales y calculadas para volver a calcularlo con el nuevo recorrido.

Comprobación: `node tests/schedule.cjs <ruta-al-paquete-linkedom>`. Este cambio no necesita otra actualización SQL; el orden se aplica al cargar, mostrar y guardar los viajes en la aplicación.


### Punto de salida

Al crear o editar una parada, marca **Punto de salida** para fijarla como la primera parada real del viaje, aunque otra parada tenga un horario anterior. Solo hay un punto de salida: elegir otro sustituye al anterior. El resto de paradas conserva el orden por fecha y hora. Al desmarcarlo se vuelve al orden cronológico completo.

La opción también se conserva al elegir la ubicación en el mapa. Si un miembro propone un punto de salida, la salida actual se mantiene hasta que el admin acepta esa propuesta. No hace falta otra actualización SQL.


### Varios coches en un viaje

En instalaciones existentes, ejecuta **`supabase/add-trip-cars.sql`** una sola vez en el SQL Editor, después de las actualizaciones anteriores, y recarga. No vuelvas a ejecutar `schema.sql` sobre las tablas existentes. Una instalación nueva puede usar el `schema.sql` completo.

Como admin, abre **Coches y personas** en la barra superior del viaje. Puedes añadir tantos coches como necesites, darles nombres distintos y asignar cada persona a un coche. Guarda para aplicar nombres, reparto de personas y permisos en una sola transacción. Si el viaje era local, iniciar sesión y guardar esta distribución crea una copia compartida; el original local se conserva.

El selector de coche del admin permanece en Inicio, Ruta, Día a día, Gastos, Balance y Estadísticas. Cambiarlo cambia el recorrido, los gastos, el balance, el presupuesto, los viajeros y los parámetros de combustible mostrados. Los miembros no tienen selector ni controles de asignación: reciben los itinerarios, gastos privados y viajeros del coche asignado. Como excepción, todas las propuestas, votos e identificadores de coches del grupo son comunes. La base de datos sigue bloqueando las lecturas y escrituras de los demás datos privados de otros coches por la API.

Los coches nuevos empiezan con una copia del recorrido y de los parámetros de combustible del coche actual, sin duplicar sus gastos, pagos ni presupuesto. Ajusta el consumo y el combustible de cada vehículo en sus ajustes. Las personas que se trasladan dejan de participar en gastos nuevos del coche anterior. Sus gastos, repartos y balances históricos se conservan allí; pueden seguir apareciendo en el balance como parte del historial. Los coches vacíos necesitan al menos una persona asignada antes de registrar un gasto nuevo.

Al aceptar una propuesta, el admin selecciona los nombres de los coches en la tarjeta: cada nombre funciona como un interruptor y cambia de color cuando está seleccionado. **Todos** selecciona o deselecciona el conjunto. Se preselecciona el coche donde se propuso la parada; para aceptarla hace falta seleccionar al menos uno. La decisión y la incorporación a todos los coches elegidos se guardan juntas. Los votos y propuestas pendientes pertenecen al coche de origen.

La gestión permite añadir y renombrar coches y mover personas; conserva los coches existentes para no perder sus historiales. Eliminar el viaje desde Mis viajes elimina todos sus coches compartidos. Las copias locales, backups, CSV e impresiones se refieren al coche activo.

Comprobaciones adicionales:
- `node tests/cars.cjs <ruta-al-paquete-linkedom>`: selector en todas las pestañas, controles según rol, asignaciones, formularios de gastos históricos, selección de coches para propuestas y cierre de sesión.
- `node tests/cars-database.cjs <ruta-al-paquete-pglite>`: esquema completo, aislamiento entre coches, permisos de asignación, conservación de gastos, aprobación para varios coches, conflictos de revisión, publicación atómica y borrado del grupo.


### Lista de participantes en Coches y personas

El editor tiene dos pasos visibles: **1. Tus coches**, para poner nombres claros, y **2. Asignar personas**, con el participante a la izquierda y su selector de coche a la derecha. La lista incluye al admin, identificado con su rol y email, a los colaboradores con cuenta y a las personas sin cuenta. Los cambios se aplican al guardar.

Si ya instalaste la versión anterior de varios coches, ejecuta `supabase/update-car-contributors.sql` una vez. Actualiza solamente la función de asignación para incluir siempre al admin; no recrea tablas ni borra viajes. Las instalaciones nuevas o que aún no hayan instalado varios coches usan el `schema.sql` completo o el `add-trip-cars.sql` actualizado, respectivamente.


## App logo

Put your PNG logo in `assets/logo/logo.png`, keeping that filename. The app header, browser icon and PWA manifest already use this path. Instructions are in `assets/logo/README.txt`.


### Gastos para todo el viaje y fotos de facturas

En instalaciones existentes, ejecuta **`supabase/add-shared-expenses.sql`** una sola vez, después de las actualizaciones de varios coches, y recarga TripTrail. Crea el registro de facturas compartidas, el cálculo del reparto en el servidor y el bucket privado `trip-receipts` con sus permisos. No vuelvas a ejecutar el esquema completo sobre las tablas existentes. Las instalaciones nuevas usan el `schema.sql` completo en Supabase, donde el esquema Storage ya existe.

En **Nuevo gasto**, activa **Para todas las personas del viaje, sin importar el coche** para cargar los participantes de todos los coches. Cada persona tiene un interruptor de inclusión; no hay campos para cambiar porcentajes en la factura. Los pesos base se configuran en los ajustes del admin y se normalizan entre las personas incluidas. Si todos los incluidos tienen un peso de cero, primero debe corregirlo el admin.

El servidor comprueba los participantes y calcula el reparto en céntimos, asignando los céntimos sobrantes de forma determinista. Cada coche registra solo su parte del gasto. La factura conserva el importe total y su reparto completo. Un coche puede mostrar al pagador de otro coche como contraparte en su balance, sin mostrar los gastos privados de ese otro coche. Las deudas de cada coche corresponden a su propia parte y se liquidan por separado. Una factura cuyo coche de origen no tenga participantes incluidos sigue apareciendo allí como información, con coste cero para ese coche.

Solo el admin puede editar o eliminar gastos existentes. La edición de notas o foto mantiene el reparto y los coches históricos si no cambia la selección de personas. Al cambiar la selección o el alcance se utiliza la configuración actual del admin. Borrar una factura compartida elimina todas sus partes juntas.

Puedes adjuntar una foto JPG, PNG o WEBP de hasta 10 MB. En viajes compartidos se guarda en Storage privado; **Ver gasto y recibo** usa un enlace temporal de cinco minutos. En viajes locales la foto se guarda como adjunto en el dispositivo. Un backup con archivos incluye también las fotos compartidas, descargadas con los permisos de la cuenta actual; importar el backup remapea los identificadores de los recibos. Las copias locales de un coche conservan sus propios importes, no convierten una parte en la factura global completa. Al publicar un viaje local, las fotos locales se conservan en el original; adjunta de nuevo la imagen en el gasto compartido para subirla.

Los recibos que quedan sin referencia tras reemplazar fotos o borrar viajes permanecen privados en Storage y pueden requerir limpieza desde el panel de Supabase. Los fallos al guardar una foto nueva intentan retirar el archivo recién subido; un recibo que ya está asociado a un gasto no puede borrarse con ese permiso de limpieza.

Comprobaciones: `node tests/bills.cjs <ruta-al-paquete-linkedom>` y `node tests/bills-database.cjs <ruta-al-paquete-pglite>`. Las pruebas de Storage usan un catálogo aislado; no realizan subidas reales. `tests/storage-fixture.sql` se utiliza solo en las pruebas, nunca en Supabase.


### Temas y modales

Los diálogos y botones simples heredan explícitamente el color del tema. Los controles nativos usan `color-scheme`, los valores desactivados y de solo lectura mantienen texto legible, y el texto secundario y de estado usa colores separados de los acentos decorativos.

Los modales tienen menos espacio entre campos, anchos ajustados al contenido y una zona central desplazable; los botones de acción permanecen visibles. En pantallas táctiles los controles principales conservan una altura mínima de 44 px y los campos de texto usan 16 px para evitar el zoom de enfoque en móviles. Los diálogos de cuenta y de selección son más estrechos, y las notas y el recibo comparten fila en pantallas amplias.

`node tests/interface.cjs` comprueba la paleta de ambos temas, el contraste de texto y controles, la herencia de los diálogos y sus acciones de cierre. Estas comprobaciones no sustituyen una revisión visual en un navegador real.


### Maps, routes and toll pricing

TripTrail uses OpenStreetMap tiles, HeiGIT Pelias searches and autocomplete, OpenRouteService routes and Overpass OSM toll information. HERE is disabled and needs no key. Unknown toll prices remain unknown; they are never displayed as zero.

The database update and `travel-api` function are deployed to `bimewwdykigfuxrnimam`. The existing `OPENROUTESERVICE_API_KEY` is used securely for both routing and Pelias. No Nominatim settings are required. No private credentials belong in this folder.

Development: serve on port 5500. For GitHub Pages, use Settings > Pages > Source: GitHub Actions; the included workflow packages only public frontend files. Configure the future GitHub Pages origin in `TRIPTRAIL_ALLOWED_ORIGINS` and its full app URL in Supabase Auth URL settings.

See [deployment and service configuration](docs/travel-api.md). Do not rerun `schema.sql` on the existing database.

## Equipaje y paradas por coche

Equipaje aparece despues de Estadisticas, tambien en la navegacion movil. Permite anadir objetos generales o pulsar la mochila de una parada para vincularlos a esa actividad. Cada coche conserva su propia lista y sus marcas de preparado; se incluyen en backups y exportaciones.

Los participantes pueden anadir y marcar objetos de su coche; pueden quitar los propios y el admin puede quitar cualquiera. El admin cambia de coche con los botones superiores. En una parada, el icono del coche abre una seleccion multiple: Todos o coches concretos. Al crear una parada se seleccionan todos por defecto. Los cambios se guardan de forma atomica y se rechazan si otra persona modifico el viaje mientras tanto.

Actualizacion aplicada al proyecto conectado: `supabase/add-packing-and-stop-cars.sql`. No hace falta ejecutar SQL de nuevo. Para una instalacion existente distinta, ejecutar ese archivo una vez; el esquema completo ya incluye las funciones para instalaciones nuevas. Recargar para instalar el service worker v27.

## Propuestas y horarios automaticos

Los participantes pueden usar el + entre paradas para proponer una intermedia. El editor permite calcular el trayecto con ORS, indicar llegada o salida y editar sus propias propuestas pendientes. El mapa dibuja los recorridos propuestos con geometria de ORS, trazo discontinuo y color del autor. Los horarios siguientes se muestran como provisionales hasta la decision del admin.

La primera parada marca la salida del viaje. Cada llegada posterior deja un minimo de 2 horas antes del siguiente trayecto; las horas de llegada, salida y cambios de dia se calculan con las duraciones ORS guardadas. Se respetan los dias elegidos y los horarios explicitos cuando son compatibles; si no lo son, la salida siguiente se retrasa. No se piden rutas nuevas por cambiar solo la hora. Las paradas se ordenan automaticamente, conservando las inserciones entre actividades y la salida designada.

Correccion aplicada a los textos de Equipaje. Actualizacion de Supabase `supabase/add-proposal-timing.sql` ya aplicada al proyecto conectado; no es necesario ejecutar SQL. Service worker v28; recargar la app para actualizar todos los scripts.


### Ideas sin día

Las propuestas sin fecha se muestran en **Ideas sin día** y como marcadores aislados en el mapa. No intervienen en el cálculo ORS, los kilómetros ni los horarios provisionales. El autor puede editar su propuesta y el admin puede asignar o cambiar el día conservando los votos. Al asignarlo, la propuesta entra en la vista previa cronológica; sigue pendiente hasta su aprobación. Para instalaciones existentes, aplicar `supabase/add-proposal-unscheduled.sql` antes de publicar el frontend v29. La base de datos rechaza aceptar una propuesta sin día, también al seleccionar varios coches.


### Propuestas compartidas entre coches

Todas las propuestas pendientes y sus votos son comunes a los miembros del mismo viaje, incluso si pertenecen a coches distintos. No se comparten los gastos ni las paradas confirmadas de otros coches. El administrador elige uno, varios o todos los coches antes de aceptar; una propuesta aceptada solo pasa al itinerario de los coches seleccionados. En instalaciones existentes, aplicar también `supabase/add-group-proposals.sql` después de `supabase/add-proposal-unscheduled.sql` antes de publicar v29.


### Invitaciones privadas por enlace

Para instalaciones existentes, ejecutar `supabase/add-trip-access.sql` después de las migraciones de coches y propuestas de grupo. En Miembros y compartir, el administrador copia el enlace, actualiza solicitudes y autoriza o rechaza indicando el coche. El invitado inicia sesión, solicita acceso y pulsa Comprobar autorización. El enlace por sí solo no concede acceso. Los nuevos miembros empiezan con peso de reparto cero; revisar Viajeros después de aprobar. En Supabase Auth, permitir la URL de GitHub Pages como redirect URL para confirmaciones de correo.


### Confirmación de correo en GitHub Pages

En Supabase Authentication → URL Configuration, configurar Site URL como `https://laurasinu2.github.io/TripTrail/` y añadir esa URL y `https://laurasinu2.github.io/TripTrail/**` a Redirect URLs para conservar `?join=...`. El registro siempre indica `emailRedirectTo` hacia la web publicada, también para invitaciones. Mantener el enlace `{{ .ConfirmationURL }}` en la plantilla Confirm signup. Los enlaces antiguos que contengan localhost deben sustituirse por una nueva confirmación.


### Acceso a la aplicación

El antiguo PIN local se ha retirado. Los viajes compartidos mantienen la autenticación de Supabase y los permisos de acceso. Los viajes locales siguen disponibles en el dispositivo; al arrancar se elimina únicamente la antigua preferencia `tt-pin`.


### Imágenes del mapa y política de OpenStreetMap

Las teselas de `tile.openstreetmap.org` requieren un Referer HTTP válido. La aplicación usa `strict-origin-when-cross-origin`: las solicitudes externas HTTPS incluyen el origen de GitHub Pages, pero no la ruta ni los parámetros de invitación. No usar `no-referrer` ni `same-origin` como política global. El navegador gestiona la caché HTTP de teselas; el service worker no intercepta solicitudes externas. Consultar https://operations.osmfoundation.org/policies/tiles/ si el proveedor continúa bloqueando la carga. No intentar eludir bloqueos; revisar las condiciones del proveedor.


### Capas de puntos de interés e Ir ahora

Capas opcionales apagadas inicialmente: parkings, picos, esquí, pueblos, supermercados, gasolineras y miradores. La consulta manual de una zona alrededor del centro del mapa (zoom mínimo 8, radio máximo 40 km) usa Overpass público con máximo 20 resultados por categoría, caché temporal, intervalo mínimo 20 segundos y pausa ante límites. No hay consultas al desplazar el mapa. Los centros de vías/relaciones son aproximados; comprobar accesos. Fuente: OpenStreetMap. Google Maps/Waze reciben únicamente coordenadas del destino. Ir ahora crea o actualiza una parada con salida en la hora local de confirmación para administradores; miembros envían una propuesta fechada pendiente de autorización. La estimación ORS parte de la parada anterior, no de la ubicación GPS. Las capas no requieren cambios SQL. Para un volumen público mayor, usar proveedor contratado o instancia propia de Overpass.


Capas v43: botón de icono de capas encima de las opciones del mapa, consultas GET explícitas, zoom mínimo 8 y radio decreciente al acercarse. No hay reintentos automáticos ante bloqueos de Overpass.


### Capas v44: teselas vectoriales en lugar de búsquedas Overpass

El selector de capas carga automáticamente las teselas de OpenFreeMap/OpenMapTiles (datos OSM) visibles al activar una categoría. Usa Leaflet.VectorGrid 1.3.0 bajo demanda; se mantiene una única rejilla para todos los filtros. Sin solicitudes de búsqueda Overpass, sin claves nuevas, sin botón Cargar zona. El navegador reutiliza la caché HTTP. Las capas aparecen desde zoom 8 según la disponibilidad de los datos por nivel: puntos pequeños suelen requerir mayor zoom; no todos los datos OSM están incluidos. Esquí muestra estaciones/remontes y zonas de deportes de invierno disponibles como POI, no el trazado completo de las pistas. Los puntos se abren con las opciones de navegación y parada existentes. No se descargan datos cuando todas las capas están apagadas.


### Equipaje reutilizable (v45)

Crear y editar contenedores desde Equipaje, mover objetos y seleccionarlos para varias paradas sin duplicarlos. Eliminar contenedores conserva objetos; desvincular una parada no elimina el material. Se conservan los grupos de actividades anteriores. Los administradores pueden guardar con las funciones existentes; para miembros, aplicar `supabase/add-packing-containers.sql`. Datos separados por coche.


### Consumo estimado por coche (v47)

El conductor se elige entre los viajeros activos asignados al coche; un conductor ya está incluido en el consumo base. Peso por pasajero adicional: 75 kg configurable; equipaje vacío/ligero/medio/lleno: 0/20/45/80 kg o peso personalizado; barras/cofre/carga de techo: pesos y pérdidas aerodinámicas orientativas. Referencia DOE: https://www.fueleconomy.gov/feg/driveHabits.jsp (aprox. 1% de pérdida de MPG por 45,36 kg adicionales; un cofre grande reduce MPG 2–8% en ciudad, 6–17% en carretera, 10–25% en autopista). Conversión de pérdida de MPG a litros mediante 1/(1-pérdida). Factores de barras, carga, pesos y velocidad son hipótesis de planificación, no mediciones. La opción de velocidad (desactivada por defecto) usa distancia/duración de tramos ORS ya calculados y no trata una velocidad media como velocidad instantánea; en tramos manuales o sin tiempo usa factor neutro. Si el consumo base ya incluye la carga, no se vuelve a sumar. No se estiman desniveles, clima ni consumo real. Autonomía teórica con depósito lleno. No altera gastos ni solicita nuevos datos de rutas. Configuración guardada en car JSON por coche, sin migración SQL.


### Reorganizar equipaje (v48)

Títulos de contenedor destacados y selector múltiple con desplegables, contador y selección de todo un contenedor. Los movimientos mantienen identificadores, asociaciones a paradas y preparación. Administradores y viajes locales guardan en una operación; colaboradores reutilizan el RPC de edición existente por objeto, con permisos de autor y aviso si hay un error parcial. No requiere SQL nuevo.


### Equipaje compartido entre coches (v49)

Aplicar `supabase/add-shared-packing.sql` antes de usar la versión. Un catálogo por grupo de viaje, filtrado en servidor por coche. Los contenedores y objetos nuevos son compartidos por defecto; se puede restringir cada uno. Un contenedor privado limita todos sus objetos; una restricción individual dentro de un contenedor compartido solo se muestra en su coche. La primera consulta importa el equipaje anterior de cada coche conservando su privacidad, estado de preparación y asociaciones. Los datos antiguos siguen como copia histórica en el documento del coche; el catálogo nuevo es la fuente de verdad. No usar simultáneamente versiones anteriores que escriban en el inventario antiguo. Cambiar de coche y actualizar sincroniza las listas. El catálogo no se incluye todavía en las exportaciones locales antiguas.


### Enlaces de paradas y propuestas (v50)

Tres campos opcionales: `placeUrl`, `ticketsUrl`, `activityUrl`. Se guardan en el JSON de paradas y propuestas, se mantienen al elegir una ubicación en el mapa y al aprobar la propuesta. Visibles en las tarjetas, itinerario, detalles de propuestas, mapa y navegación; solo se muestran enlaces rellenados y válidos. Se aceptan URL HTTP/HTTPS, sin credenciales ni caracteres de control; se abren en otra pestaña con noopener noreferrer. No se consultan ni descargan las páginas enlazadas. Sin cambios SQL.


### Interfaz compacta (v51)

Los enlaces de lugar, entradas y actividad se muestran únicamente como iconos SVG con etiqueta accesible y tooltip. Comparten la fila de acciones en las tarjetas de ruta y propuestas. Se reducen márgenes, rellenos y espacios del resumen, navegación, tarjetas, mapa, equipaje y formularios, conservando el tamaño de los títulos de contenedores y áreas táctiles de 44px para las acciones principales en dispositivos táctiles. Sin cambios de datos ni SQL.


### Equipaje de propuestas (v52)

Aplicar `supabase/add-proposal-packing.sql` (incluye el catálogo compartido, no borra el catálogo existente). Las propuestas pendientes, incluso sin fecha, tienen botón de equipaje y lista de objetos. Permiten seleccionar objetos existentes o crear nuevos con contenedor y visibilidad. El UUID de la propuesta se conserva al aceptar; el equipaje queda asociado a la parada definitiva. Al rechazar definitivamente, un trigger en la misma transacción desancla esa propuesta de todo el catálogo del grupo y elimina solamente los objetos que estaban asociados exclusivamente a ella. Los objetos sin asociaciones y los contenedores no se eliminan; votar en contra no provoca limpieza. Los miembros pueden editar la selección de propuestas pendientes del grupo, respetando la visibilidad por coche. Ejecutar `supabase/tests/proposal-packing.sql` para comprobar la función de limpieza sin modificar datos reales.


### Equipaje de propuestas v53

El botón de mochila abre directamente el selector de material, también desde el mapa. La carga inicial del catálogo no bloquea la apertura y se verifica el viaje y la sesión tras la consulta. Si falta la actualización SQL v52 o falla la escritura, se muestra un error específico. El SQL `supabase/add-proposal-packing.sql` sigue siendo necesario; si ya se aplicó correctamente no hace falta volver a ejecutarlo.


### Selector compacto de equipaje (v54)

Paradas y propuestas: dos desplegables independientes, selección existente y creación de nuevos objetos, con contadores. El selector de destino permite crear un contenedor en línea, con nombre y opción exclusiva del coche. Guardar el contenedor lo crea inmediatamente y lo selecciona sin perder las marcas ni los nombres de objetos pendientes. Cancelar la creación vuelve al destino previo. Cancelar el formulario principal no elimina contenedores ya guardados. Sin cambios SQL.


### Peajes visibles en el mapa (v55)

Los límites de tramos de peaje detectados por ORS se muestran siempre en la ruta confirmada (entrada/salida), incluso sin una consulta de precios. No necesariamente coinciden con cabinas físicas. La capa de peajes de OpenFreeMap está activa por defecto y muestra puntos pequeños cuando están incluidos en las teselas de la zona y nivel de zoom. Los marcadores de ruta son círculos rojos de 32 px, por delante de otras marcas; los puntos de teselas usan 18 px. Al pulsar se muestra nombre y tarifa disponible; los datos no registrados siguen como precio no disponible, nunca cero. Las consultas de tarifas siguen siendo manuales y se pueden iniciar desde un marcador de ruta; no hay solicitudes extra a ORS ni Overpass al abrir el mapa. El selector de día filtra los marcadores de ruta. Sin SQL ni cambios en la función de Supabase.


### Viñetas (v56)

Suiza: aviso ámbar una vez en la primera entrada del país en la ruta (o inicio si ya está dentro), únicamente si ORS identifica una sección de autopista de pago en Suiza (countryinfo 193, waycategory bit 1). Precio oficial BAZG 40 CHF, años 2026/2027; años adquiridos por coche en Ajustes. Se conserva el símbolo rojo de cabina física; gantries y túneles/puentes identificados tienen símbolos separados, límites sin clasificación son grises. Los datos desconocidos no se inventan; no se presume viñeta por atravesar el país. El cálculo de rutas sigue utilizando la opción ORS evitar peajes global, que no permite excepciones específicas por viñeta; no se habilita automáticamente todo peaje con una viñeta adquirida. Los precios OSM se desglosan, no se presenta un total agregado que pueda duplicar la viñeta. Requiere desplegar `travel-api` actualizado (core.mjs conserva countryRanges/wayCategoryRanges); luego pulsar Carreteras para refrescar datos antiguos. No requiere SQL. No se han verificado otros países con viñeta ni vehículos pesados/remolques; comprobar condiciones oficiales. Fuente https://www.bazg.admin.ch/en/faq-vignette-and-e-vignette-purchase .


### Símbolos de peaje (v57)

Los límites de vías de pago no clasificadas vuelven al círculo rojo original; el popup aclara que no necesariamente son cabinas físicas. Viñetas ámbar, gantries violetas y túneles/puentes azules cuando hay evidencia de esa clasificación. Sin SQL ni cambios en travel-api respecto de v56. Google Routes no se ha integrado.


### Viñetas por primera vía de pago (v58)

Un único marcador por país y por coche, en la primera sección de autopista de pago detectada por ORS de todo el recorrido, no en la frontera. Suiza, Chequia, Eslovaquia y Hungría agrupan los límites de autopista identificados como viñeta; se conservan cabinas, gantries, cargos explícitos y túneles/puentes identificados. Austria y Eslovenia pueden tener tramos con tarifa independiente; Bulgaria y Rumanía incluyen otras carreteras, por lo que su aviso es orientativo y conserva límites ambiguos. Países/IDs: https://giscience.github.io/openrouteservice/technical-details/country-list ; operadores: https://edalnice.gov.cz/en/electronic-passes-in-central-europe . Suiza 40 CHF y vigencia oficial: https://www.bazg.admin.ch/en/faq-vignette-and-e-vignette-purchase . Las otras tarifas y vigencias se consultan en enlaces oficiales, no se inventan importes. No se calcula por país cuando faltan rangos ORS. Se compensa el escalado de teselas vectoriales en zoom superior al nativo para impedir iconos gigantes. No se integra Google Routes: requiere facturación aunque tenga franquicia gratuita. No requiere SQL ni cambios adicionales de travel-api si ya está desplegada v56.


### Catálogo francés experimental (v59, feature/peajes-francia)

Sin nueva API de pago ni cambios SQL. Fuentes: [matrices APRR/AREA](https://www.data.gouv.fr/datasets/tarifs-autoroutes-aprr), Pierlou Ramade, Licence Ouverte 2.0, febrero 2026; [estaciones](https://www.data.gouv.fr/datasets/gares-de-peage-du-reseau-routier-national-concede), Ministère de la Transition écologique, ODC-BY, edición 2025. Los CSV se descargan y validan al consultar tarifas, una vez por caché de navegador; también existe importación manual si CORS/red falla. Los archivos completos no se pudieron descargar durante el desarrollo; las cabeceras están documentadas. El catálogo no se presenta como un conjunto nacional completo. La búsqueda manual funciona por pareja dirigida, fecha y clase (1–5). La estimación automática exige país Francia, dos cabinas físicas OSM ya asociadas a la geometría real por el servidor, coincidencia única de nombre (o estación oficial a <=45 m), extremos del mismo tramo de pago, tarifa compatible con distancia y fecha. Se rechazan casos ambiguos, trayectos partidos por paradas, entradas/salidas parciales, cargos explícitos, fechas fuera de 01/02/2026–31/01/2027. Los importes se presentan como subtotal parcial separado del OSM; nunca se suman automáticamente ambos ni se presenta la entrada y salida como dos cargos. No se incluyen aún VINCI, Sanef ni otras concesiones. Revisar la clase francesa real del vehículo y la vigencia oficial antes de viajar. El mapa y las viñetas siguen funcionando aunque los catálogos no estén disponibles. Pruebas sintéticas: `node tests/fr-tariffs.cjs`.


### Revisión del catálogo francés (v60)

Se incluye `fr-tariffs.js` en el empaquetado Pages y se conserva la caché CSV durante las actualizaciones de la PWA. La consulta de catálogo se puede abrir antes de tener una ruta, y los cálculos franceses pueden iniciarse sin Overpass. Las estaciones oficiales a <=35 m de la geometría y dentro de 2 km de cada límite ORS permiten presentar una pareja candidata únicamente si ambas estaciones son unívocas y la distancia y tarifa concuerdan. Estas estimaciones se identifican como provisionales, no se suman al subtotal confirmado y no sustituyen cargos independientes. Las parejas previamente obtenidas no desaparecen al caducar la consulta OSM; se invalidan por itinerario, usuario y fechas. La clase francesa se conserva durante los redibujados. Los enlaces CSV corresponden a los recursos publicados en data.gouv.fr; la descarga completa sigue sin poder verificarse en el entorno de desarrollo. No requiere SQL.


### Datos reales revisados (v61)

Se corrige el formato AREA (`libelle_gare_entree`, `libelle_gare_sortie`, IDs), distinto de APRR. Los ficheros suministrados tienen 21.505 registros APRR, 955 AREA y 1.266 puntos de estación. APRR tiene etiquetas de salida aparentemente concatenadas: se muestran solo salidas reconocibles, sin reconstruir tarifas ni inventar nombres. Las estaciones con sufijo Entrée/Sortie comparten alias y se conserva la posición original. Las estimaciones geométricas provisionales pueden funcionar sin `countryRanges` si ambas estaciones oficiales coinciden; no se presentan como tarifas confirmadas. La compilación Pages descarga los CSV originales, verifica tamaño y SHA-256 exactos y los incluye como datos del mismo origen en el artefacto publicado. Si la descarga falla o el recurso cambia, los archivos originales pueden colocarse en `data/fr-tariffs/` usando los nombres de manifest.json. La rama ejecuta una validación independiente de los datos completos sin publicar la web. No se necesita SQL ni nueva API. Los archivos binarios del chat no se han transferido directamente al repositorio; se emplean sus hashes para validar la descarga en CI.


### Estaciones oficiales francesas (v62)

Los 1.266 puntos del CSV y las geometrías del SHP suministrado coinciden a 1 cm en Lambert-93. Se dibujan únicamente estas estaciones en Francia, no límites ORS ni registros OSM duplicados. Se agrupan las posiciones próximas del mismo nombre y los puntos coincidentes; en el zoom general se evita solapamiento visual y se priorizan estaciones del recorrido. Los puntos fuera del recorrido se muestran desde zoom 8. La capa de peajes vectoriales OSM se desactiva en vistas que intersectan la envolvente francesa (la API de estilo no da coordenadas por punto); los marcadores de ruta de otros países y las viñetas permanecen. Si faltan rangos de país en rutas antiguas, solo se ocultan límites cercanos a estaciones oficiales. Las tarifas se calculan al mostrar el mapa y cambiar la clase, usando geometría ORS y los CSV locales, sin Overpass. Las coincidencias de parejas consecutivas son estimaciones (70 m máximo de cercanía, cobertura de vía de pago, nombres y distancia coherentes), las parejas alternativas que comparten un paso no se suman. No se asignan tarifas inventadas a estaciones fuera de los catálogos APRR/AREA. Los popups muestran las tarifas de la ruta y el subtotal parcial. No requiere SQL ni cambios backend.

La v62 muestra además las tarifas de febrero de 2026 como referencia no vigente para viajes fuera del periodo, sin sumarlas al subtotal estimado. El test de estaciones comprueba el importe de AREA Aix Nord–Rumilly y APRR Beaupont–Beaurepaire usando las coordenadas originales y geometrías sintéticas de prueba.


### v63 · Ventanas de estaciones individuales

Cada ventana muestra únicamente las parejas de tarifa que incluyen la estación seleccionada, con el papel de entrada/salida. Si varios puntos comparten un icono por el zoom, se selecciona una estación explícitamente. Las tarifas ajenas y el subtotal del viaje permanecen en el resumen general de peajes. No se asigna un precio de otro tramo a una estación sin cobertura. Las ventanas abiertas se actualizan cuando cambia el cálculo. Sin cambios SQL ni backend.


### v64 · Catálogos PDF y presupuesto orientativo

Añade una selección de tarifas factuales de los PDF aportados: ASF/VINCI (clase 1, páginas 1–3, corredor A7/A9/A54/A709, 01/06/2026); Sanef (páginas 2–3, clases 1–2, pares principales); SAPN (páginas 2–6, algunas parejas y tarifa base Montesson, clases 1–5). No son las matrices completas. El catálogo PDF conserva fuente y página, no inventa distancias, y solo vincula parejas con nombres reconocidos, recorrido plausible y sin conflictos con CSV. Los kilómetros ORS de pago dentro de Francia se intersectan con countryRanges y se restan los intervalos cubiertos por parejas no ambiguas. Para la parte restante se muestra una horquilla orientativa de coste por km calibrada con los percentiles 25 de APRR y 75 de AREA para distancias tarifarias 20–500 km (redondeo hacia fuera). No es un intervalo estadístico ni un máximo garantizado. Las tarifas históricas se identifican como referencias. No incluye cargos de otros países ni viñetas; estos conservan su propio sistema. Montesson muestra tarifa base como referencia, sin sumarla automáticamente. No se asigna al azar el presupuesto a una cabina. Sin SQL, sin claves API nuevas. El fichero de precios PDF es una transcripción parcial, no el PDF original.


### v65 · Tramos de pago seleccionables

Las cabinas francesas conservan los iconos oficiales, pero las parejas de tarifas no ambiguas se muestran como líneas rojas continuas sobre la geometría real del recorrido, recortadas en los puntos de entrada y salida. Las estimaciones por kilómetros restantes son líneas rojas discontinuas, con su intervalo separado. El popup de la línea indica entrada, salida, distancia, fuente y clase; no duplica el importe en los iconos de ambas cabinas. Las parejas ambiguas permanecen en el resumen y no se dibujan como cargos confirmados. Se respeta el filtro por día y la previsualización de rutas. Los túneles y puentes identificados por OSM mantienen un punto independiente, incluso dentro de Francia; se muestra la tarifa si existe, sin inventarla. El precio fijo publicado de Montesson permanece como referencia de punto. Fuera de Francia se conserva el sistema existente de marcadores y viñetas. No requiere SQL ni backend.


### v66 · Italia y resumen de peajes

Catálogo de referencia 2026: Mont Blanc (ATMB), Fréjus (SFTRF/SITAF), Gran San Bernardo (SISEX) y Munt la Schera (EKW). Detección conservadora por cercanía a la coordenada del túnel, países y metadatos de pago ORS; el icono se coloca sobre el túnel, no pretende ser una cabina exacta. Tarifas sencillas por dirección/clase admitida; Munt la Schera en taquilla, temporada y día; no se presuponen descuentos de retorno. Precios por paso, excluidos los kilómetros aproximados de túneles del presupuesto de autopistas. Italia: referencia clase A ASPI 0,07869–0,09315 EUR/km (01/01/2026), no tarifa universal de todas las concesiones; otros vehículos pendientes. Los tramos estimados italianos son rojos discontinuos. Resumen pulsable en cabecera, inicio y panel de combustible, con tramos, túneles, viñetas y cargos sin precio. Suma por moneda original, no convierte CHF; asterisco para cobertura parcial. No se asigna cero a rutas sin datos. Sin claves, SQL ni backend nuevos. Fuentes: https://www.autostrade.it/en/web/autostrade/servizi-al-cliente/pedaggio/come-si-calcola-il-pedaggio ; https://www.atmb.com/telepeage-tarifs/les-tarifs-au-tunnel-du-mont-blanc-pour-les-vehicules-legers/ ; https://www.sftrf.fr/en/tarifs-tunnel/ ; https://www.sitaf.it/en/tariffs-and-passes/ ; https://letunnel.com/en/ ; https://www.tunnelticket.ch/en/page/prices . Los importes y cobertura requieren revisión para fechas posteriores.

La v67 espera la misma promesa de cálculo cuando se abre el resumen durante la carga y reutiliza las detecciones de túneles en el dibujo de marcadores. Añade pruebas de regresión para tarifas por sentido, temporada, exclusión de túneles y total.


### v68 · Elegir trayecto de parada a parada

Botón Elegir ruta A → B en cada parada con anterior. Consulta una ruta normal rápida con peajes permitidos, alternativas ORS cuando la distancia lo permite (límite alojado de 100 km), otra política sin autopistas si falta una alternativa distinta y una ruta evitando peajes. Compara tarifas por coche (sin combustible); no inventa costes ausentes ni convierte monedas. La opción económica es la menor estimación media comparable, no un mínimo global. Si falta una opción distinta lo indica. Una selección explícita guarda la geometría real y la política en routeChoices, identificada por las coordenadas dirigidas y el modo, independientemente de los UUID de las paradas. Se conserva al recalcular. Los coches del grupo con el mismo A→B comparten elección, y por defecto usan la política del coche principal y reutilizan geometrías coincidentes. Se guardan con las revisiones existentes de cada coche, sin tocar gastos ni personas; si algún guardado falla se avisa. No es una transacción atómica entre coches. Los tokens de cotización OSM no se copian entre coches; la estimación local sigue disponible. Sin SQL ni backend nuevo.

La v69 añade pruebas de selección y compartición, renueva un token OSM ausente únicamente si el servidor devuelve exactamente la geometría guardada, y explica que la elección por tramo prevalece sobre la configuración general. No se altera una ruta seleccionada para obtener un precio.
