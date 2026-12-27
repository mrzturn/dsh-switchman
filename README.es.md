# dsh-switchman

[English](./README.md) | [简体中文](./README.zh.md) | [繁體中文](./README.zh-TW.md) | [日本語](./README.ja.md) | [한국어](./README.ko.md) | **Español** | [Français](./README.fr.md) | [Deutsch](./README.de.md) | [Italiano](./README.it.md) | [Português](./README.pt.md) | [Русский](./README.ru.md)

## Instrucciones de sesión

En Ajustes → dsh-switchman → **Instrucciones**, usa los editores Markdown para definir texto antes y después del prompt del sistema. Cada sesión nueva fija sus valores; los cambios posteriores no afectan a las sesiones existentes. En preajustes normales ambos textos van en la capa de sistema; el posterior queda al final al crear o reconstruir el prompt, aunque pueden añadirse después otras secciones de sistema. Los preajustes de prompt completo usan el campo separado anterior al primer mensaje de usuario y colocan también la doctrina predeterminada de switchman en la capa de usuario, con menor prioridad que el sistema. El plegado de Switchman protege ese mensaje, pero la compactación nativa de DSH puede modificarlo o eliminarlo. Las instrucciones consumen contexto; si el almacén de instantáneas falla o está dañado, una sesión puede no iniciarse o continuar.

> **La familia switchman**, mismo autor, misma filosofía de despacho: [opencode-switchman](https://github.com/mrzturn/opencode-switchman) (el original para OpenCode) · [zcode-switchman](https://github.com/mrzturn/zcode-switchman) (el port para ZCode) · **dsh-switchman** (este repositorio, la versión para DeepSeek Harness).

![dsh-switchman — el nivel de agua del contexto maneja la palanca del guardagujas y cada tarea toma su carril](docs/assets/hero.svg)

> Contexto con medidor. Cada tarea encuentra su carril.

## Por qué lo necesitas

Trabajando con DSH, tarde o temprano te topas con dos cosas: la sesión pesa cada vez más — el historial hincha el contexto hasta cientos de miles de tokens, el modelo empieza a olvidar, a ir lento y a encarecerse, y el /compact manual de por medio pierde detalles en cada compresión; y cuando un agente delega, lo hace por razones equivocadas — la tarea es pesada, o el paralelismo está ahí a mano —, y un subagente recién lanzado vuelve a deducir todo lo que la sesión ya sabía, lo que cuesta más de lo que ahorra.

dsh-switchman es un plugin para [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH). Una vez instalado, el modelo principal sigue trabajando él mismo — solo que con más criterio: elige sus batallas, manda las tareas menores a carriles baratos y deja que el enrutado por intención aterrice lo urgente o lo difícil en el modelo correcto, reservándose para sí lo que de verdad merece hacerse en persona; desecha lo hinchado y destila lo esencial — la conversación ya digerida se pliega en resúmenes compactos mientras el nivel de agua mide cada gasto, y el contexto viaja siempre ligero de equipaje; y cuando delegar está realmente justificado — higiene de contexto, una segunda perspectiva o tu petición explícita —, puede incorporar compañeros de equipo permanentes que se reparten el trabajo en un tablero compartido mientras él se reserva el despacho y la aceptación; nunca forma un equipo solo porque haya mucho que hacer. No es un modelo nuevo: es un reglamento de despacho enganchado a DSH, más una página de configuración. En concreto hace diez cosas:

**1. Recorte automático del contexto: la sesión se alarga, el coste se queda plano.** Un `/compact` manual te hace esperar, pierde detalle y atraviesa la caché de prompt del proveedor. El motor de recorte automatiza todo eso: los tramos ya digeridos de la conversación se pliegan en resúmenes deterministas y compactos en las fronteras de inactividad (los escribe un side model; bajo presión de emergencia el plegado es mecánico, sin llamada a modelo), y cada petición saliente se reconstruye a partir del estado de pliegue desde entonces — los bloques de resumen sustituyen a los tramos plegados, y la cola viva se conserva literal. El registro de sesión almacenado nunca se reescribe, y nada toca el flujo en pleno streaming. Los pliegues solo añaden y la reconstrucción es determinista: el prefijo serializado queda idéntico byte a byte entre pliegues y la caché del proveedor sigue acertando; cualquier fallo interno cae en fail-open hacia el paso transparente — nunca una petición rota. Cuatro niveles completamente automáticos (compuerta de crecimiento / línea de presupuesto / presión / emergencia), más un modo advisory en el que el modelo pliega por su cuenta — la mecánica, más abajo, en «Recorte automático del contexto».

**2. Nivel de agua del contexto: la sesión larga no se desborda.** Cada turno contabiliza los tokens de la sesión en vivo, y tres líneas de nivel aprietan por etapas: 80k (soft, ajustable) pide lecturas más estrechas — solo la ingesta voluminosa de bajo valor puede despacharse, nunca porque la presión sea alta; 130k (hard) recorta el presupuesto de lectura por llamada y empuja al cierre; 200k (force) lanza la entrega automática — escribe el documento de entrega (el registro de sesión de solo añadido es la copia completa), compacta el contexto y despierta la sesión para continuar, sin que el trabajo se corte. Los subagentes en segundo plano que sigan corriendo en el momento de la entrega tampoco se pierden: id, descripción de la tarea y ruta del informe quedan escritos en el documento de entrega, y la sesión que continúa sabe dónde recoger los informes en vez de volver a despachar el trabajo; cada subagente despachado lleva además su propio techo duro independiente: al alcanzarlo, termina con un resumen HANDOFF. El nivel lee la vista tras el recorte — lo que el modelo ve de verdad —, así que una sesión muy plegada ya no queda clavada en las líneas altas. Sin motor de plegado (recorte apagado o solo medición) la escala no se aplica tal cual, sino que se deriva de los mismos tres valores — force y hard conservan cada uno el 90% de su valor (hard nunca por encima del force derivado), soft es el primero en llegar entre el valor soft e inicio de sesión + 20k (`wmNoFoldTiers` = `derive`; `inherit` usa los valores tal cual se escribieron) — y las líneas soft y hard liberan un permiso de despacho estrecho: una subtarea autocontenida que necesite varios pasos de herramientas, o una lectura cuyo resultado bruto sea grande, ya puede despacharse, mientras que la lectura del camino crítico, las decisiones y la verificación se quedan en mano. Con plegado activo, estas líneas no llevan texto de despacho más allá de esa cláusula estrecha. Si la automatización no te encaja: `/ctx-pause` detiene todas las acciones (la medición sigue corriendo), `/ctx-resume` lo devuelve en cualquier momento — y tras reiniciar también vuelve solo; `/ctx-handover` lanza esa misma entrega a demanda, sin esperar al techo. Un subagente que vuelve en su nivel de agua entrega la tarea — eso nunca es el final del trabajo: el contexto del padre lleva una línea de ejecución que nombra al subagente, qué estableció y qué queda, con la etiqueta exacta para el próximo despacho, y la doctrina convierte la continuación en un deber. La continuación es por defecto un subagente nuevo (el mismo hijo solo mientras el plegado esté activo y su contexto esté en o por debajo de su línea soft); tres continuaciones seguidas sin que el resto encoja detienen la línea y preguntan al usuario. Con plegado activo, las líneas soft y hard del subagente callan — el motor de plegado gestiona el contexto — y cada resultado de lectura tiene su propio tope (`wmFoldReadCapTokens`, 8000 tokens): un `read` / `glob` / `grep` demasiado grande se recorta al tope con un aviso que indica el siguiente `offset` / `limit`; la lectura sigue en el mismo turno y no se rechaza nada, `bash` cuenta pero nunca se recorta.

**3. Enrutado por intención: entra el mensaje, el modelo toma su puesto.** Eliges «Automático (enrutado por intención)» para la sesión y cada mensaje del usuario pasa primero por un clasificador pequeño que lo tipifica y lo deja en el mejor candidato — cada candidato lleva una nota de capacidades de una línea que orienta la elección. La decisión queda fijada por turno: si la confianza no llega o la ventana de caché sigue abierta, se mantiene el modelo actual (su caché de prompt sigue rindiendo); solo se cambia cuando la confianza sobra o el modelo actual no está entre los candidatos. El cambio ocurre en silencio en la capa de llamada — nada de ruido de «modelo cambiado» en la sesión — mientras un chip sobre el cuadro de entrada muestra la ruta y la confianza en vivo. Como clasificador valen tanto los modelos de decisión pequeños como los modelos de chat genéricos; candidatos, umbrales y ventana de caché están siempre a una página de ajustes.

**4. Agent Teams: de ir por libre a llevar un equipo.** Activado por defecto: la doctrina de equipo viene activa desde la instalación; para volver al despacho ligero por subagent, basta con apagarla. Dos interruptores independientes en la página de ajustes: **Agent Teams** inyecta la doctrina de equipo (orquestación self-first: el trabajo se queda por defecto en esta sesión y solo se delega por higiene de contexto o para una segunda perspectiva + verificación por niveles + disciplina de tablero compartido) y activa el Agent Teams de DSH automáticamente — el modelo principal puede incorporar compañeros permanentes (`spawn_teammate`), poner trabajo en el tablero compartido (`team_task_*`) y escribirse con ellos. Cuándo formar equipo sigue una disciplina clara: cada turno se evalúa contra tres etiquetas estructurales de restricción — subtareas paralelizables, límites de permisos, brechas de capacidad — y con al menos dos se cumple la precondición estructural para un equipo permanente — si delegar o no lo decide sigue siendo la regla self-first, y cuando se delega, el equipo es el canal preferido; si no, el despacho por subagent sigue siendo la vía por defecto cuando una delegación se justifica y los equipos solo se forman si lo pides explícitamente; el peso de la tarea, el volumen de lectura y la presión de contexto nunca son motivos para delegar. Apagado, las cláusulas de equipo desaparecen sin rastro, y nunca se retiran herramientas a sesiones en marcha. **Sincronización de la whitelist de modelos de subagentes** escribe la unión de los seis pools, en bloque, en la whitelist de autorización de DSH — switchman es la única fuente de verdad, sin configurar dos veces (efectiva como instantánea por sesión nueva).

**5. Seis pools de despacho: a cada trabajo, su modelo.** El carril se elige primero por categoría de tarea — lo que contiene un carril jamás decide cuál se elige: economy (salida voluminosa tolerante a errores donde lo barato basta), mechanical (trabajo regido por reglas con una barrera de corrección — codemods, migraciones, andamiajes, generación de tests, consultas scripted), main (subtareas autocontenidas que exigen criterio), hard (una segunda opinión sobre una decisión que ya tienes, de otro modelo — nunca «es pesado, pásalo»), vision (solo cuando el modelo de la sesión no puede leer la entrada), review (crítica de un artefacto: revisión independiente o revisión adversarial). Las categorías solo se aplican a un despacho que la regla self-first ya justifica, así que no añaden motivo para delegar. En la página de ajustes marcas candidatos, ordenas prioridades (con anclaje opcional a las categorías S/A/B/C) y fijas un effort de razonamiento por ruta — el desplegable de categorías sale de los niveles que ese modelo soporta de verdad, no de tres genéricos. Cada turno, el prompt del modelo principal lleva consigo el bloque `[SWITCHMAN:POOLS]` — las categorías de carriles más tu tabla ordenada —, y el modelo principal elige primero el carril y después toma las entradas de ese carril en el orden en que están listadas. El modo de ejecución tiene tres estados: off / advice / enforce (enforce = los modelos fuera del pool se rechazan sin más).

**6. Preferencias de idioma: pregunta una vez, lo recuerda para siempre.** Un desplegable para cada una de las tres: respuestas, comentarios de código y documentos; el ámbito puede ser global o por proyecto (`.switchman/lang.json`). No hace falta configurarlo: la primera vez que se necesite pregunta una sola vez, en el idioma de la interfaz de tu DSH, y una vez recordado, cada sesión lo respeta automáticamente.

**7. Idioma de la interfaz: el plugin también habla tu idioma.** En lo más alto de la página de ajustes aparece una nueva sección «Interfaz» con un desplegable «Idioma de la interfaz» (clave de ajuste `uiLocale`): Auto (sigue el idioma de la app de DeepSeek Harness; valor de fábrica: chino simplificado) o cualquier idioma en el que venga la interfaz del plugin, siempre con su endónimo, sin traducir. Solo cambia la interfaz del propio plugin — la insignia de la cabecera, el panel de inicio y la página de ajustes —, no el idioma de la app de DSH: la vista previa es inmediata y sin reinicio; al guardar, la elección se recuerda; el siguiente arranque la restaura; cualquier fallo vuelve al idioma de la app; y todos los diccionarios viajan dentro del bundle, sin descargas.

**8. Verificación por niveles: cambiado, comprobado.** Cada cambio se verifica en la sesión que lo escribió; uno que toque lógica central / de seguridad / de consistencia de datos, o que alcance código que esa sesión no ha leído, pasa a verificación de un tester, y uno de más de 300 líneas o que toque esa lógica pasa además a una revisión independiente de un reviewer. El modelo del reviewer se elige anclado al modelo del agente que escribió ese diff, esquivándolo cuando se puede; si en el pool no hay forma de esquivarlo, en la conclusión se declara DOWNGRADED. Dices «no uses equipos» y al instante vuelve al trabajo en solitario.

**9. `/vision`: hasta un modelo de solo texto puede con las imágenes.** Cuando el modelo principal no sabe leer imágenes, DSH rechaza en la puerta de entrada los mensajes con imágenes. Adjunta la imagen y escribe `/vision ¿qué está mal en esta imagen?` — la imagen se entrega a un modelo del pool multimodal para leerla, y la conclusión vuelve a la sesión actual. Sobre el cuadro de entrada aparece por adelantado el aviso «el modelo actual no sabe leer imágenes»; si un envío directo de imagen es rechazado, se reescribe una vez de forma automática a `/vision` y se reenvía, sin rehacer nada a mano; con el pool multimodal sin configurar, el comando se niega y da indicaciones de configuración.

**10. Retroalimentación correctiva de ediciones fallidas: la edición fallida se explica sola.** Cuando un reemplazo literal (`edit` / `str_replace_editor`) falla con «old_str no encontrado» o «coincide varias veces», el plugin diagnostica el archivo en el acto (solo lectura, nunca escribe), intercepta el error nativo y lo sustituye por retroalimentación autocorrectiva: si el old_str falta de verdad (el archivo cambió desde que lo leíste) o si lo engañó el espacio final / la desviación de sangría (con el ancla exacta para corregir); en coincidencias múltiples, cada ocurrencia se cita con su número de línea y extractos acotados; la herramienta `edit` recibe además la sugerencia de `replace_all`; y tras el tercer fallo del mismo tipo en el mismo archivo se añade la línea de cambiar de estrategia. Activado por defecto (`editFeedbackEnabled`); el diagnóstico es de mejor esfuerzo — cualquier fallo interno deja pasar el error nativo intacto.

¿Solo tienes un modelo? Sigue mereciendo la instalación — el recorte automático, el control del nivel y la verificación por niveles no dependen de cuántos modelos tengas, y una sesión larga con un solo modelo se beneficia igual. El enrutado por intención solo tiene sentido con varios candidatos de modelo; déjalo apagado hasta que amplíes la plantilla.

## Skills incluidas

- **db-query** — verificación de MySQL / Redis en solo lectura: ejecuta SQL para cotejar datos, consulta claves de caché / TTL y la consistencia entre almacenes; rechaza cualquier escritura. Requiere inicialización en el primer uso (ver abajo).
- **git-commit-message** — genera el texto de commit conforme a la convención; solo texto, nunca hace git por ti.
- **requirement-docs** — una especificación unificada para análisis de requisitos / PRD / documentos de diseño; los entregables se archivan en `docs/requirements-and-design/`.
- **sharp-review** — revisión adversativa de una idea, plan, diseño o decisión: encuadre de premisas, debilidades reales (5 como máximo, nunca rellenadas) con evidencia y la corrección más barata, rutas alternativas, pre-mortem y veredicto «seguir / corregir una cosa y seguir / parar». Se carga solo si lo pides; no para diffs de código.
- **advisory-modes** — cinco plantillas de pensamiento bajo demanda con estructura de salida fija: aclarar primero, planificar hacia atrás desde el objetivo, mirada de experto, tabla de decisión, exprimir el material. Se carga solo cuando nombras una; nunca es el comportamiento por defecto.

## Inicio rápido

**Requisito**: DSH 0.4.0-rc.1 o superior (`engines.dsh` = `>=0.4.0-rc.1`; las versiones preliminares cuentan). En un runtime más antiguo, el gestor de plugins informa del rango como un requisito no cumplido y bloquea la instalación y la activación — ninguna versión posterior a 1.18.0 se instala allí.

1. **Instalar** — pide a un agent que lo ejecute en cualquier sesión, o ve a la página web de gestión de plugins:

   ```
   plugin_manager: install_bundle  target=dsh-switchman
   ```

   o instálalo desde un checkout local (en modo link; tras actualizar toca reinstalar con `remove_bundle` + `install_bundle`):

   ```
   plugin_manager: install_bundle  target=/path/to/dsh-switchman
   ```

   o instálalo desde una terminal con el comando `dsh` — elige el perfil según cómo ejecutes DSH:

   ```bash
   dsh plugin --profile web add dsh-switchman      # Web GUI
   dsh plugin --profile desktop add dsh-switchman   # app de escritorio
   ```

2. **Reiniciar DSH** — cierra la app por completo y vuelve a abrirla (recargar la página no cuenta) — solo así la tabla de módulos del cliente reconocerá el bundle.

3. **Configurar** — Ajustes → dsh-switchman, o «Switchman» en la barra lateral de la página de inicio. La configuración cabe en una sola página; así se ve — un repaso de arriba abajo y la tienes lista:

   Cada pestaña está plegada; abre la que estés configurando para ver su captura y sus notas.

   <details>
   <summary>General</summary>

   ![Página de configuración de dsh-switchman, pestaña «General»](docs/assets/tabs/general-es.png)

   - **Interfaz** — el idioma de la interfaz del propio plugin. En la captura está seleccionado «Español»: es la vista previa inmediata, toda la página cambia al momento; por defecto está el chino simplificado (`uiLocale` = `zh`); «Auto» sigue el idioma de la app de DSH. Se recuerda al guardar, y puedes volver a «Auto» cuando quieras.
   - **Idioma** — el idioma de lo que produce el agente. El ámbito de la captura es «Global (este perfil)» (también puede ser por proyecto, cada uno lee su `.switchman/lang.json`); los tres desplegables de respuestas / comentarios de código / documentos están fijados en «Español (es)», cada uno con su línea de estado «actual: …». Puedes no configurar ninguno: en el primer uso se pregunta una vez y se recuerda.

   </details>

   <details>
   <summary>Instrucciones</summary>

   ![Página de configuración de dsh-switchman, pestaña «Instrucciones»](docs/assets/tabs/instructions-es.png)

   - **Instrucciones** — tres campos Markdown: texto situado antes del prompt del sistema, después de él y antes del primer mensaje del usuario (el campo de capa de usuario que usan los presets de prompt completo). Las sesiones nuevas congelan el texto actual; el plegado de Switchman lo protege, aunque la compactación nativa de DSH puede reescribirlo.

   </details>

   <details>
   <summary>Despacho</summary>

   ![Página de configuración de dsh-switchman, pestaña «Despacho»](docs/assets/tabs/dispatch-es.png)

   - **Pools de despacho** — seis tarjetas en una sola columna: ligero / mecánico / principal / alta dificultad / multimodal / revisión. Cada tarjeta agrupa los modelos candidatos por proveedor; marca «orden manual» y se convierte en una lista de prioridades numerada que se reordena con ↑ ↓ ✕; junto a cada ruta puedes fijar el effort de razonamiento (por defecto «seguir el carril»). La línea de resumen superior se actualiza en vivo; en la captura: «4/6 grupos definidos · 14 clasificados · modo Consejo».
   - **Orden por capacidad + modo de ejecución** — la unión de los modelos elegidos en los seis pools, ordenada por capacidad y con los más fuertes delante (en la captura glm-5.3 anclado en S y glm-5.3-flash anclado en A); se puede reordenar y recortar; el modo de ejecución va de advice / enforce (enforce = los modelos fuera del pool se rechazan sin más).

   </details>

   <details>
   <summary>Intención</summary>

   ![Página de configuración de dsh-switchman, pestaña «Intención»](docs/assets/tabs/intent-es.png)

   - **Enrutado por intención** — el interruptor maestro, la ruta de modelo pequeño del clasificador, el tipo de clasificador (chat / systemone), la lista de candidatos independiente (cada uno con su nota de capacidades), la ventana de caché / umbral de confianza / timeout / presupuesto de historial y un modelo de respaldo opcional. Al activarlo, el selector de modelos gana la entrada localizada «Automático (enrutado por intención)» y sobre el cuadro de entrada aparece el chip con el modelo en ruta y la confianza.

   </details>

   <details>
   <summary>Restricciones</summary>

   ![Página de configuración de dsh-switchman, pestaña «Restricciones»](docs/assets/tabs/constraints-es.png)

   - **Restricciones** — la capa consultiva P0: la línea de etiqueta `[SWITCHMAN:CONSTRAINTS]` con la tabla de skills anotadas, el directorio del registro de skills (por defecto `<cwd>/.dsh-switchman/skills/`), los bloques `[SWITCHMAN:POOLS-FEEDBACK]` y `[SWITCHMAN:POOLS-DIFF]`, la observabilidad de los resultados de despacho y la retroalimentación correctiva ante fallos de edición. Solo asesoramiento: el comportamiento de despacho no cambia.

   </details>

   <details>
   <summary>Nivel</summary>

   ![Página de configuración de dsh-switchman, pestaña «Nivel»](docs/assets/tabs/watermark-es.png)

   - **Nivel de agua del contexto** — los tres umbrales (en la captura 80000 / 130000 / 200000), el presupuesto de lectura por llamada (3500), el comportamiento del umbral duro (dejar pasar limitando / bloquear), el interruptor de entrega automática, el techo independiente para subagentes y el selector «Niveles sin plegado» (`wmNoFoldTiers`: derivar de los valores de arriba — lo predeterminado — o usarlos sin cambios): todo en esta zona. Abajo, una línea de comandos: `/ctx-pause` pausa la intervención · `/ctx-resume` la reanuda · `/ctx-handover` escribe el documento y entrega ahora mismo (conduce la sesión a la frontera de inactividad antes de compactar; el resultado puede tardar unos minutos). Con plegado activo, el **tope de lectura en modo plegado** (`wmFoldReadCapTokens`, 8000) acota lo que puede devolver un solo resultado de `read` / `glob` / `grep` — un resultado demasiado grande se recorta con un aviso y las lecturas siguientes del turno siguen su curso (`bash` se cuenta pero nunca se recorta).

   </details>

   <details>
   <summary>Recorte</summary>

   ![Página de configuración de dsh-switchman, pestaña «Recorte»](docs/assets/tabs/trim-es.png)

   - **Recorte del contexto** — el modo de recorte y el interruptor de recorte automático, el plegado por escalones (T1 / T2 / T3), la compresión por presupuesto, la intención de tarea protegida, los umbrales de crecimiento / incremento / presión / emergencia, los modelos de resumen y de reserva para el plegado, y el registro de depuración.

   </details>

   <details>
   <summary>Equipos</summary>

   ![Página de configuración de dsh-switchman, pestaña «Equipos»](docs/assets/tabs/teams-es.png)

   - **Equipo de agentes** — los dos interruptores, modo de equipo y sincronización de la lista blanca, vienen encendidos; en la captura están encendidos, y debajo de cada uno hay una línea de estado de sincronización.

   </details>

   <details>
   <summary>MCP</summary>

   ![Página de configuración de dsh-switchman, pestaña «MCP»](docs/assets/tabs/mcp-es.png)

   - **MCP** — el gestor MCP de DSH: cada servidor disponible en este perfil, con acciones para probar, reiniciar, editar y quitar, además de un formulario para añadir uno. Los cambios de esta pestaña se guardan y surten efecto al instante.

   </details>

   <details>
   <summary>Skills</summary>

   ![Página de configuración de dsh-switchman, pestaña «Skills»](docs/assets/tabs/skills-es.png)

   - **Skills** — las skills que DSH lee de los directorios nativos (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`); las integradas (`advisory-modes`, `sharp-review`) van marcadas. Activa, edita, elimina o crea una skill directamente.

   </details>
    <details>
    <summary>Memoria</summary>

    ![La página de ajustes de dsh-switchman, pestaña Memoria](docs/assets/tabs/memory-es.png)

    - **Memoria** — los tres interruptores de arriba (activar, escritura del agente, límite del índice) se guardan con la página; el gestor de memoria de abajo lista los recuerdos de un proyecto en tres vistas (archivados, por archivar, papelera) con fijar / editar / olvidar, selección y procesado por lotes, un formulario de creación que **Nuevo recuerdo** abre junto a las vistas y que se pliega tras guardar (un recuerdo creado ahí queda archivado de inmediato), y guarda por su cuenta. El selector de proyecto muestra en cada nivel la cantidad de memorias **por archivar** y avisa al lado, de forma destacada, cuando hay memorias pendientes; el selector de **idioma de la memoria** de al lado fija el idioma en que se escriben las entradas nuevas (valor global por defecto, cada proyecto puede omitirlo); mientras la página tenga cambios sin guardar, la entrada **Switchman** de la barra lateral muestra un punto rojo.

     </details>

     <details>
     <summary>Carpetas del proyecto</summary>

     ![La página de ajustes de dsh-switchman, pestaña Carpetas del proyecto](docs/assets/tabs/projects-es.png)

     - **Carpetas del proyecto** — el interruptor superior se guarda con la página; el gestor de abajo enumera, para cada workspace, el directorio principal, las carpetas asociadas y el nivel de acceso de cada una (Solo lectura / Editable). Permite añadir carpetas por workspace con «Añadir carpeta» (el selector de directorios nativo) y gestionarlas con el menú de nivel y «Quitar»; los cambios se guardan al instante.

     </details>

 4. **Verificar** — en la cabecera de la sesión aparece la insignia ⚡ «delegación autónoma» (al lado, ◇ muestra el modelo de la sesión actual); o pregúntale directamente al modelo «¿cómo se titula la última sección de tu system prompt?» — debería mencionar el reglamento de dsh-switchman.

**Inicialización de db-query en el primer uso** (las dependencias del script se instalan dentro del directorio del skill y no ensucian el proyecto):

```bash
bash <install-dir>/skills/db-query/scripts/setup.sh
```

**Recomendaciones para el clasificador:** para desplegar el modelo de decisión en local, lo recomendable es servir `d3:4b-mxfp8` con Ollama: elige el tipo de clasificador «endpoint de decisión (systemone)», rellena el endpoint con `http://127.0.0.1:11434/v1/systemone` y pon `d3:4b-mxfp8` como nombre del modelo. Si vas con el clasificador de chat del catálogo LLM, mejor un modelo pequeño en la nube, o un modelo local pequeño sin capacidad de pensamiento (razonamiento): desactivar el pensamiento reduce a la vez la latencia y la tasa de fallos por timeout de clasificación.

## Configuración predeterminada

Esto es todo el conjunto de valores tras una instalación nueva (fuente autoritativa: el esquema zod de `host/config.js`).

**Interfaz e idiomas**: `uiLocale` = `zh` (chino simplificado; `auto` sigue el idioma de la app de DSH); `langScope` = `project`; `langConversation` = `zh-CN`; `langComments/Docs` = vacíos (valor de fábrica; si se vacía, se pregunta una vez en la primera conversación y se recuerda; el idioma de comentarios y documentos sigue al de la conversación).

**Pools de despacho**: los seis carriles (economy/mechanical/main/hard/vision/review) arrancan sin candidatos (= los modelos por defecto del sistema, sin intervenir); el orden manual y el effort fijado, apagados/vacíos; `dispatchEnforce` = `advice` (solo aconseja, no obliga).

**Nivel de agua del contexto**: soft `80000` / hard `130000` / force `200000` tokens; presupuesto de lectura por llamada `3500`; conducta al pasarse del presupuesto `cap` (recorta y avisa); `wmAutoHandover` = encendido (en force, escritura del documento de entrega + compactación automáticas); el techo duro de subagentes = encendido (200k compartidas); sin motor de plegado las tres líneas se derivan de estos valores — force × 0.9, hard = el 90% de hard (nunca por encima del force derivado), soft = min(soft, inicio de sesión + 20k) — solo se adelantan, nunca se retrasan (`wmNoFoldTiers` = `derive`; `inherit` usa los valores tal cual se escribieron). Con plegado activo, las líneas soft/hard del subagente callan y el tope de lectura por resultado `wmFoldReadCapTokens` = `8000` tokens se aplica a `read` / `glob` / `grep` (un resultado demasiado grande se recorta al tope con un aviso que indica el siguiente `offset` / `limit`; más adelante en el turno no se rechaza nada; `bash` contado, nunca recortado). Continuación de la entrega: un HANDOFF `partial` de un subagente abre un recordatorio de ejecución en el padre hasta que un hijo de continuación arranca de verdad (un despacho que DSH rechaza lo deja ahí) o empieza un turno del usuario; tres continuaciones seguidas sin que se vea encoger el resto — una lista sin desglosar nunca lo muestra → STOP y preguntar al usuario, y un turno del usuario reinicia esa cuenta.

**Agent Teams**: `teamsMode` = encendido; `syncWhitelist` = encendido (los dos interruptores son independientes entre sí).

**Retroalimentación de ediciones fallidas**: `editFeedbackEnabled` = encendido (reescribe con diagnóstico de solo lectura los fallos nativos de las herramientas de edición; apagado, los errores nativos pasan intactos).

**Enrutado por intención** (no disponible de fábrica; hacen falta clasificador + al menos un candidato + encender el interruptor maestro): `intentEnabled` = apagado (apagado, la entrada Auto queda oculta y las sesiones que ya la tenían elegida caen en la cadena de respaldo); ruta del clasificador sin configurar; tipo de clasificador `chat`; lista de candidatos vacía (las categorías preinstaladas solo entran en el enrutado cuando se les asigna un modelo); ventana de caché `300` s / umbral de confianza para el cambio `80` / timeout de clasificación `60000` ms; historial de `6` mensajes / `1200` caracteres; la `intentFallbackRoute` opcional sin definir, con su propio effort al valor por defecto del modelo si más adelante se configura; `intentContextWindow` = `250000`.

**Recorte de contexto**: `trimEnabled` = encendido; `trimMode` = `auto` (avisos + herramientas de plegado + folds automáticos en el límite de inactividad: crecimiento / línea de presupuesto / presión / emergencia); compuerta de crecimiento `22500` + incremento `55000` tokens; línea de presupuesto activada (objetivo de compresión = actual × `0.5`, con el presupuesto del pool como techo); presión `45%` / emergencia `90%`; avisos advisory `50%` / `80%`; cola protegida `6` mensajes; tope de cadencia de folds `30` por hora; modelo secundario sin definir (sigue el proveedor/modelo de la sesión, no el effort de la llamada de sesión); sin un pin de effort explícito, se usa el nivel de razonamiento más bajo habilitado según los metadatos del modelo, se elige `off` para los modelos de solo interruptor, y se omite el effort cuando el razonamiento no es compatible o los metadatos no están disponibles (valor por defecto del modelo). La destilación en escalera comparte esa ruta y esa política; una ruta fold-fallback configurada tiene un pin de effort independiente con el mismo valor por defecto según el modelo. **Plegado en escalera activado** — T2 destila los resúmenes T1 acumulados (masa de 8000 tokens, ≥3 bloques), T3 destila T2 (masa de 6000 tokens, ≥2 bloques); el motor nunca muestra al modelo un nivel de agua, un porcentaje ni un número de progreso — detalles en la sección «Recorte automático del contexto» más abajo y en [docs/ladder-fold.md](./docs/ladder-fold.md).

**Notas de serie**: ① que el enrutado por intención no venga disponible de serie es intencionado: tres pasos para activarlo (clasificador, candidatos, interruptor); ② la ventana efectiva de Auto vale 250000 de serie — la barrera de seguridad garantiza 0.8×ventana ≥ force (200000), así que la línea de compactación del núcleo (200000) cae justo sobre la línea de entrega suave (200000); ③ lo más perceptible de serie es el trío de niveles: 80k estrecha las lecturas / 130k aprieta la lectura / 200k entrega automáticamente (documento + compactación) — sin tocar ningún ajuste.

## Memoria

Ajustes → dsh-switchman → pestaña **Memoria** (activada por defecto: `memoryEnabled`) da al modelo una memoria duradera basada en archivos. Los recuerdos son archivos Markdown con frontmatter YAML bajo `<DSH_HOME>/.dsh-switchman/memory/` — `projects/global/` para lo que vale en todas partes y `projects/<key>/` por proyecto, siendo la clave el nombre del directorio del repositorio más un hash corto de su directorio common de Git (los worktrees enlazados comparten un proyecto; fuera de un repositorio se usa el directorio de la sesión). Cada uno tiene nombre, tipo (`user`, `feedback`, `project`, `reference`, `other`), una descripción de una línea y un contenido de hasta 4 KB. Mientras la función está activada, cada paso lleva un índice breve de los recuerdos del proyecto actual y globales — nombre, descripción, tipo, origen y fecha, como máximo `memoryInjectMax` líneas (por defecto `12`, `0` = ninguna) — y el modelo lee o escribe a demanda con `sw_memory_get`, `sw_memory_list`, `sw_memory_save` y `sw_memory_forget`: como máximo cinco guardados por sesión, y el contenido que parece un secreto se rechaza en toda ruta de escritura. Con `memoryAgentWrite` desactivado, la memoria es de solo lectura para el agente y solo esta pestaña edita.

El **gestor de memoria** de la pestaña lista los recuerdos de un proyecto en tres vistas — **Archivados** (lo que ve el modelo), **Por archivar** (guardado pero no inyectado: lo que escribe el modelo aterriza aquí y solo entra en el índice cuando se archiva desde esta pestaña, o cuando una sesión *posterior* vuelve a guardar la misma entrada; volver a guardarla en la misma sesión no cuenta) y la **papelera** — con una casilla por fila: haz clic en un nombre para leer el contenido, **Fijar** / **Editar** / **Olvidar** desde la fila — olvidar exige un segundo clic y mueve la entrada a la **papelera**, donde se restaura o se elimina definitivamente — y crea otros nuevos con **Nuevo recuerdo** junto a las vistas: el formulario se abre al pedirlo, se pliega tras guardar y un recuerdo creado ahí queda archivado de inmediato (sin fijar). Marca varias filas y la barra de lote las trata a la vez — archivar, desarchivar, fijar, olvidar, restaurar o eliminar definitivamente; olvidar y eliminar por lote piden un segundo clic, y cada petición lleva el sello de conflicto de su fila. **Editar** también abre el historial conservado (las últimas cinco versiones); un guardado que compitió con otro escritor se rechaza como conflicto en lugar de sobrescribir. Cada cambio se guarda por sí solo y nunca ensucia el guardado de la página. Nuevas rutas bajo `/api/dsh-switchman/memory`: `projects`, `trash` e `history` (`GET`), la colección y `status` (`POST`), `item` (`GET` / `PUT` / `DELETE`), `restore` y `purge` (`POST`). `language` (`GET` / `PUT`) lee y fija el idioma de un nivel. Las cantidades del selector vienen de `projects`: cada fila trae `inbox` (entradas aún sin archivar), `memoryLanguage` (el ajuste del nivel: `""` sin ajuste, `auto` = lo decide el modelo, o un código de la lista permitida) y `effectiveLanguage` (lo que rige en el nivel: su propio ajuste y, si no, el global; `""` = lo decide el modelo). El ajuste es una preferencia y no contenido — sin sello, gana la última escritura — y se inyecta como una línea en el contexto final, para que la cabecera estática se mantenga byte a byte.

## Carpetas del proyecto

Ajustes → dsh-switchman → pestaña **Carpetas del proyecto** (activada por defecto: `projectFoldersEnabled`) permite que el modelo conozca los directorios que abarca realmente un workspace. Un workspace de DSH tiene un directorio principal, pero un proyecto suele abarcar varios repositorios: el frontend aquí, la API allí, un paquete compartido en otro sitio. Asocia esas carpetas al workspace y asigna un nivel de acceso a cada una:

- **Solo lectura** — el modelo ve y puede leer la carpeta en todas las sesiones; se rechazan `edit`, `write`, `str_replace_editor`, `apply_patch` y `ssh_download` dentro de ella, y los comandos no pueden usarla como directorio de trabajo.
- **Editable** — además de solo lectura, permite escribir: la carpeta se registra como raíz escribible del sandbox de la sesión (se vuelve a registrar tras reanudar o bifurcar) y los comandos pueden ejecutarse desde ella (`workdir` de la herramienta shell y directorio de trabajo de un terminal nuevo).

Desde entonces, cada sesión incluye una breve línea `[SWITCHMAN:PROJECT-FOLDERS]` con el directorio principal y el nivel de cada carpeta; los subagentes también la heredan. El interruptor se guarda con la página; la lista inferior se guarda por separado: **Añadir carpeta** abre el selector de directorios nativo (se rechazan las carpetas iguales al directorio principal o que lo contengan), y el menú de nivel y **Quitar** escriben al instante. Si otra pestaña cambia algo a la vez, se vuelve a cargar en lugar de sobrescribirlo. Las carpetas que DSH adjunta por su cuenta al workspace (recursos de entorno 0.4) aparecen como **Editable** solo para conocimiento (DSH las adjunta por sí mismo; su nivel no se cambia aquí). La insignia **Carpetas del proyecto · N** de la cabecera muestra las carpetas de la sesión abierta (pasa el cursor para ver rutas y niveles) y abre esta pestaña.

Limitaciones conocidas: los dos niveles se apoyan en las raíces escribibles de todo o nada de DSH y en las protecciones propias del plugin, por lo que no bloquean `cd <folder> && …` dentro del texto de un comando, una redirección del shell o un `tee` hacia la carpeta, el acceso directo al sistema de archivos desde `cua_run_code` ni el confinamiento de procesos de Windows en **Solo lectura**; las herramientas MCP o de plugin desconocidas quedan fuera de la protección; las sesiones cuyo host fija su propio directorio de trabajo no reciben ni permisos ni protecciones.

## Skills

«Ajustes → dsh-switchman → **Skills**» enumera las skills de los directorios nativos (`.dsh/skills`, `.agents/skills`, `~/.dsh/skills`, `~/.agents/skills`) — leídas directamente del disco, así que una skill añadida en cualquier lugar aparece al instante — más las skills que resuelve el registro global y las incluidas con dsh-switchman — todo descubierto automáticamente, nada se registra a mano. Cada fila tiene un interruptor: una skill del sistema de archivos se apaga escribiendo `disable-model-invocation` / `user-invocable` en su propio frontmatter (volver a activarla restaura lo que tenía el archivo; un interruptor escrito a mano nunca se elimina), una skill incluida con dsh-switchman se alterna desde los ajustes del plugin; el registro recoge el cambio por sí solo, así que se aplica sin reiniciar. **Las skills incluidas con dsh-switchman están marcadas y solo se pueden encender o apagar, nunca eliminar.** Una skill que un plugin registra en el registro global, o que vive en un lugar de solo lectura (un paquete, el bundle de la app, `.system`), se lista con su motivo de bloqueo y no puede cambiarse aquí. Las skills que un preset de agente añade por su cuenta — su directorio de skills incluido y los plugins que contiene, como `office` o `computer-use` — pertenecen a las sesiones de ese preset y no se listan aquí.

Haga clic en el nombre de una skill para ver su descripción, cuándo usarla, proveedor, archivo, quién puede invocarla y su cuerpo. Una skill propia (bajo un directorio de skills en el que puede escribir) se puede **editar** (descripción y cuerpo; las demás claves del frontmatter quedan como están) o **eliminar** (el botón pide un segundo clic) desde su fila. **Las skills nuevas se crean en el formulario bajo la lista**: un nombre en minúsculas, dígitos y guiones sencillos, una descripción y el cuerpo Markdown; se guarda como `~/.dsh/skills/<nombre>/SKILL.md` y sube a la lista de inmediato. **Volver a examinar** relee el registro. Cada cambio se guarda por su cuenta y nunca marca como pendiente el guardado de la página. Rutas nuevas bajo `/api/dsh-switchman/`: `skills` (GET), `skills-toggle`, `skills-create`, `skills-update`, `skills-delete`.

## Servidores MCP

Ajustes → dsh-switchman → pestaña **MCP** gestiona los servidores MCP de DSH: la misma lista que posee el `mcp-manager` nativo (transportes stdio y streamable-HTTP, entorno, cabeceras, tiempos de espera, carga de herramientas), por lo que los servidores siguen visibles en los ajustes nativos y siguen en ejecución al guardar otras pestañas. La pestaña se guarda por separado: su botón **Guardar** escribe solo esta lista, los cambios sin guardar nunca entran en el guardado de la página y un punto en la pestaña los marca. **Probar** comprueba un servidor directamente desde el formulario sin guardarlo (el borrador se valida y se inicia; el resultado lista las herramientas o el motivo del fallo), un servidor guardado puede **Reiniciarse** en su sitio y la insignia de estado sigue el estado en vivo del gestor. Los nombres deben coincidir con `[A-Za-z0-9_-]{1,32}`; si al guardar la lista había cambiado en otro lugar, se avisa del conflicto con la lista actual en lugar de sobrescribirla.

La pestaña comienza con un **inventario de todos los servidores MCP que declara este perfil** —configuración del gestor, filas de `@deepseek-ai/dsh-mcp-manager/server` y servidores registrados por plugins—, cada uno con su origen y estado en vivo. Una entrada de configuración se desactiva, se edita en un formulario en línea o se elimina desde su fila; cada cambio se guarda al instante por su cuenta tras la misma valla de conflictos. Una fila de servidor se edita aquí, pero se desactiva con su propio campo «disabled» y solo se elimina si el perfil la insertó; un servidor de un plugin es de solo lectura aquí (probar y reiniciar funcionan; la entrada se gestiona donde se configura ese plugin). **Los servidores nuevos se añaden en el formulario situado bajo el bloque**: una tarjeta nueva permanece allí hasta que se guarda y luego sube al inventario, donde se edita a partir de entonces. Un servidor conectado o que pasó su última prueba lleva un check verde tras su nombre y uno con fallos, un signo de exclamación rojo; **Volver a examinar** relee la lista al instante e indica junto al botón si terminó bien.

## Recorte automático del contexto

Las sesiones largas salen baratas: los tramos de conversación ya consumidos se pliegan en resúmenes deterministas compactos — de forma totalmente automática y sin romper la caché de prompts del proveedor. En un límite de inactividad, el motor de trim (`host/context-trim/`) elige los tramos que vale la pena plegar, un modelo secundario escribe el resumen (solo bajo presión de emergencia se recurre a un fold mecánico sin llamada al modelo secundario) y el fold se confirma en el estado de folds de la sesión. A partir de ahí, cada petición saliente se reconstruye desde ese estado — los bloques de resumen sustituyen a los tramos plegados y la cola viva queda intacta. La sesión almacenada jamás se reescribe, y nada ocurre en mitad de un stream.

Niveles de automatización (`trimMode`):

- **`off`** — solo medir: el muestreo de uso y de aciertos de caché sigue funcionando; sin banner ni folds.
- **`advisory`** — el modelo de la sesión se pliega a sí mismo: se exponen las herramientas `ctx_trim_fold` y `ctx_trim_status` más la cabecera de protocolo. Cuando la presión de la sesión alcanza `trimAdvisoryPercent` de la ventana efectiva, el motor añade un aviso de plegado fijado como sufijo `user/message` al final de la surface activa de la sesión (no a la cabecera system del dispatch) — se repite de inmediato al escalar a crítico y se elimina cuando la presión baja de la línea. En la línea crítica el propio motor ejecuta un fold mecánico de alivio (enfriamiento de 90 s, `trimCriticalRelief` = encendido).
- **`auto`** (predeterminado) — todo lo anterior más folds automáticos en el límite de inactividad, en cuatro escalones: una compuerta de crecimiento (crecimiento > `trimGrowthTokens` medido desde el mínimo tras el último plegado — el ancla que mantiene la compuerta activa tras plegados que confirman en puntos altos de la view — Y un incremento comprimible contiguo ≥ `trimIncrementTokens`), una línea de presupuesto (`trimBudgetEnabled`, activada por defecto: un techo absoluto de min(presupuesto del pool, actual × `compressBudgetRatio`) que se sitúa entre presión y crecimiento y comparte el suelo de incremento de la compuerta, atrapando las views que un fold confirmado dejó por encima del presupuesto), un escalón de presión (`trimPressurePercent` de la ventana de contexto) y un escalón de emergencia (`trimEmergencyPercent` — un fold mecánico con su propio enfriamiento).

Las claves principales están abajo — el conjunto completo (también `trimAdvisoryRepeatMs`, `trimLadderEnabled` y los umbrales de la escalera, `trimBudgetEnabled`, `compressBudgetRatio`, `trimProtectTaskIntent`) vive en Ajustes → dsh-switchman; los valores por defecto salen de `host/config.js`:

| Clave | Por defecto | Significado |
| --- | --- | --- |
| `trimEnabled` | `true` | Interruptor maestro. Apagado desactiva folds y métricas por completo (el listener degenera en puro paso a través). |
| `trimMode` | `auto` | `off` solo medir / `advisory` folds dictados por el modelo / `auto` folds dictados por el sistema. |
| `trimGrowthTokens` | `22500` | Compuerta de crecimiento: pliega cuando la view saliente crezca esto desde el último fold. |
| `trimIncrementTokens` | `55000` | Compañera de la compuerta: el incremento comprimible contiguo también debe alcanzar este tamaño. |
| `trimPressurePercent` | `45` | Escalón de presión: pliega cuando el uso de la view alcance este porcentaje de la ventana de contexto. |
| `trimEmergencyPercent` | `90` | Escalón de emergencia: fold mecánico forzado (sin llamada al modelo secundario) a este porcentaje. |
| `trimAdvisoryPercent` | `50` | Línea de aviso advisory: al alcanzar este porcentaje de la ventana efectiva, el motor insta al modelo a plegar ya con `ctx_trim_fold` (solo modo advisory). |
| `trimAdvisoryCriticalPercent` | `80` | Línea crítica: al cruzarla repite el aviso de inmediato (cambio de banda), y la banda crítica repite cada 45 s en lugar del limitador de misma banda de 120 s `trimAdvisoryRepeatMs`. |
| `trimWindowTokens` | `0` | Límite de ventana efectivo para el cálculo de niveles: se calcula sobre min(ventana del modelo, límite). `0` = sigue a `wmForceTokens`. |
| `trimCriticalRelief` | `true` | Alivio crítico advisory: al alcanzar la línea crítica el propio motor ejecuta un plegado mecánico (estilo emergencia), con enfriamiento de 90 s. |
| — | — | Los porcentajes de trim no son comparables con el medidor de contexto del compositor: trim divide el último prompt pagado (max de view/wire) por la ventana efectiva (límite incluido); el medidor muestra la proyección del próximo prompt sobre la ventana completa del modelo. |
| `trimProtectedTail` | `6` | Los últimos N mensajes nunca se pliegan. |
| `trimMaxFoldsPerHour` | `30` | Tope de cadencia de folds por hora móvil para el modelo secundario (los de emergencia quedan exentos). |
| `trimSideModel` | sin definir | Ruta del modelo secundario que escribe los resúmenes. Vacía = seguir el provider/model de la sesión, sin heredar el effort de esa llamada; la destilación ladder también usa esta ruta. El effort del resumen admite un pin manual independiente; si no se fija, los metadatos del modelo recomiendan el nivel de reasoning habilitado más bajo; si el modelo solo tiene interruptor sí/no, se elige off. Si no admite reasoning o faltan metadatos, no se envía effort y se conserva el comportamiento predeterminado del modelo/adaptador. |
| `trimFoldFallbackModel` | sin definir | Ruta de reintento cuando falla el modelo secundario de resúmenes; un fold de presión degrada entonces a mecánico. Vacía = sin respaldo. El modelo de respaldo de fold elegido manualmente tiene un pin de effort independiente; si no se fija, usa la misma recomendación por metadatos que el modelo de resumen, y si faltan metadatos, el valor predeterminado del modelo. Elige una ruta con margen en cooldowns, control de riesgo y concurrencia. |
| `trimStateDir` | sin definir | Anula el directorio del estado de folds. Vacía = `<dshHome>/.dsh-switchman/state/trim/`. |
| `surfaceFold` | `true` | Envía los folds confirmados a la superficie de la sesión (par de eventos de medición shadow-price + replace con `surfaceOp`). Apagado conserva la vista de solo empalme. |

**Rutas de activación.** Las comprobaciones de escalones se ejecutan en el límite de inactividad y, como respaldo para hosts donde los eventos de estado de inactividad son inalcanzables, tras cada finalización del flujo del modelo (limitadas a una evaluación cada 60 s por sesión). Cada decisión — folds y no-ops por igual — se añade como una línea `key=value` con marca de tiempo a `decisions.log` en el directorio del estado de folds (véase `trimStateDir`), dando a los folds una pista de auditoría fuera de línea; el vocabulario de filas (`view-applied`, filas de decisión/resultado de folds, `surface-replace`, `surface-replace skipped reason=…`) está catalogado en [docs/context-trim.md](./docs/context-trim.md).

**Verdad del cable y estado estacionario.** Las filas de decisión llevan `view=<n>` y, una vez que una respuesta ha llegado, `wire=<n>` — el prompt real del proveedor (entrada sin caché + lectura de caché + escritura de caché, muestreado del evento de uso del stream). La estimación de la view cuenta solo el array de mensajes y siempre lee menos que el cable por la sobrecarga fija (medida ≈ 17.3k: system prompt + esquemas de herramientas + persona), así que los escalones de presión y emergencia evalúan sobre `max(view, wire)`, y solo `wire` es una lectura del tamaño del prompt. En una ventana de 150k, el diente de sierra medido (sesiones reales, valores por defecto) marca el cable en ≈ 40–44k justo después de un fold ↔ 64–97.5k en el siguiente (≈27%–65% de la ventana), un fold por cada ~25k de crecimiento bruto, con el techo fijado en 97.5k por el escalón de presión y no por la ventana. Si `view` sube sin que aparezca nunca una fila `surface-replace`, lee las filas de omisión (`incomplete-seqs`, `no-service`, `compaction-lock`).

**Épocas de compactación del host.** Las referencias de fold se anclan en ids de mensaje y hashes de contenido, de modo que una compactación del propio host que reemplace el historial reenviado hace envejecer el libro entero de golpe: ningún bloque localiza su posición, la vista retrocede silenciosamente al historial sin plegar (fail-open — el registro de decisiones anota `view-applied applied=0`) y el plugin reancla su línea base de crecimiento en la vista posterior a la compactación en la siguiente petición. La compactación del host es así la capa de recorte de último recurso; los folds del plugin hacen el trabajo fino dentro de una época del host. Algunos despachos entregan matrices de solicitud u objetos de opciones totalmente congelados (el bucle de agente actual congela en profundidad las peticiones ya montadas); para ellos, `injectView` informa del resultado en el registro de decisiones: `nothing-to-apply` (no hay bloques de fold localizados — el historial sin plegar ES la vista), `in-place`/`swapped` (la vista plegada viajó con la petición) o `none` (había un fold, pero el despacho congelado no podía llevarlo — por el cable va el historial sin plegar). **El reemplazo de superficie es la ruta de envío cuando está disponible** (`surfaceFold`, activado por defecto): en el límite serial `agent/turn-stopping` más un barrido de inactividad, el plugin añade el evento de medición shadow-price al estilo del host y UN reemplazo `user/message` que lleva `surfaceOp {op:'replace', startSeq, endSeq}` con `sourceEventSeqs` cubriendo cada nodo de superficie sombreado — el mismo mecanismo que usa la propia compactación del host —, de modo que un fold confirmado llega al cable desde el nivel de origen, despachos congelados incluidos. Mientras los despachos recientes de una sesión registran `none`, la vista es solo de medición: el nivel de agua mide en su lugar la cuenta que reporta el proveedor (el escalón force y la entrega automática siguen funcionando). Los folds se pausan solo cuando el canal de superficie tampoco es utilizable — una sonda de capacidad duradera (sesión viva que expone `append`/`surface.nodes`, sin bloqueo de compactación abierto), nunca una ventana de antigüedad, de modo que un reinicio ya no congela el motor. El banner de recorte marca la línea con `wire=raw` solo cuando ningún bloque de fold ha enviado nunca un reemplazo de superficie; una sesión con un bloque ya enviado se queda en silencio tras los reinicios. Los hosts sin el mecanismo de superficie (o con la opción apagada) se quedan exactamente con ese comportamiento antiguo.

**Cómo los folds conservan los aciertos de caché.** Cada fold repaga el prefijo una vez; el objetivo es el coste amortizado, no una tasa de aciertos perfecta. El motor hace cumplir el contrato de caché: los folds son de solo añadir — la frontier solo avanza y la zona congelada no se vuelve a editar; la view se reconstruye de forma determinista a partir de (historial, estado de folds), de modo que el prefijo serializado queda idéntico byte a byte entre folds y la caché del proveedor sigue acertando; los límites de fold jamás separan una tool-call del assistant de su resultado; los últimos `trimProtectedTail` mensajes quedan exentos; y todo falla abierto — un error interno degenera en paso a través, nunca en una petición rota.

**Arbitraje de compactación (retirado en 1.11.16).** El arbitraje a nivel de preset con `auto: false` silenciaba la compactación automática de DSH para que el trim siguiera siendo el único recortador semántico. Desde 1.11.16 el bundle no modifica ningún preset, así que la compactación automática de DSH (línea de presión entre pasos, reintento por desbordamiento, compactación al cambiar de modelo) vuelve como red de seguridad de fábrica detrás del escalón de recorte, más temprano y determinista; la capa de trim ya defiende los epoch de compactación del host (reancla su base tras una compactación y pausa el plegado bajo un candado de compactación abierto). El `/compact` manual sigue funcionando, y la entrega del escalón force (que toma prestado justamente ese camino manual) queda intacta.

**La escalera (v1.11): plegado por niveles T1/T2/T3.** Cada fold de un rango sin plegar produce un bloque T1. Cuando los propios resúmenes T1 se acumulan (≥8000 tokens de masa de resumen en ≥3 bloques), el motor los destila en UN solo bloque T2; los T2 se condensan en un T3 de la misma manera — las sesiones de un mes dejan de derivar hacia arriba, porque el suelo plegado ya no crece con cada fold. Los bloques consumidos se desactivan (nunca se borran), así la cobertura sigue siendo expresable y el libro de registro sigue siendo inspeccionable. La destilación pasa por el mismo modelo secundario, con su propia cadencia de 120 s y con compuerta de masa para que siga siendo rara (cada destilación reescribe la línea desde su ancla en adelante — las compuertas de masa mantienen ese coste raro a propósito).

**Nada se filtra al modelo.** El motor nunca le dice al modelo de sesión un nivel de agua, un porcentaje de llenado, un tamaño de ventana ni una cifra de crecimiento — el juicio sigue anclado en la tarea (a un modelo al que se le dice «estás al 20 %» se le ancla «parece sano» y se niega a plegar). Lo que el modelo SÍ puede ver, bajo demanda, es `ctx_trim_status`: rangos concretos comprimibles con sus tamaños reales. Toda la medición vive en `decisions.log` y en la insignia de la página de ajustes — canales para humanos. El aviso de presión del modo advisory es la excepción deliberada: en modo `advisory` el modelo conduce el fold, así que el motor sí le dice la presión y la línea de fold, por el canal explícito de instrucciones.

**Herencia en forks.** Una sesión forkeada (fork de subagente) hereda el estado de folds del padre por copia al forkear — pero solo si el estado del padre existe y el historial del hijo realmente resuelve la frontier del padre; si no, el hijo arranca limpio. Una herencia por hijo, idempotente entre reinicios.

**El banner de niveles lee la view.** El banner de niveles informa del recuento de tokens de la view saliente (lo que el modelo ve de verdad tras el plegado) en lugar del recuento almacenado, así una sesión muy plegada ya no clava el nivel de agua en el escalón hard.

## Cómo funciona

- La mitad Host (`index.js` + `host/`) inyecta las secciones estables a nivel de bytes del system prompt (idioma / carriles / protocolo de nivel de agua / equipo) más la línea de nivel en vivo a través de la instantánea de runtime-context del final (un canal que añade en lugar de reescribir la cabecera del prompt, de modo que la caché de prompt del proveedor queda intacta), además de la doble compuerta de presupuesto de lectura y enforce, y cuatro comandos slash (el trío ctx + `/vision`). Todos los ajustes, una vez guardados, surten efecto en el siguiente ensamblado del prompt, sin reinicio. En sesiones PTC (llamadas programáticas a herramientas), el guardián PTC se renderiza como sección final y repite que toda herramienta nombrada debe invocarse dentro de un programa `run_code` (`await tools.name(args)`), lo que hace mucho menos probables los rechazos `unknown tool` cuando las doctrinas o los catálogos de skills nombran herramientas directamente (una mitigación a nivel de prompt, no una garantía firme).
- La mitad Client (`client.js`) pinta la página de ajustes, la insignia ⚡ y la marca de modelo ◇ en la cabecera de la sesión y el aviso dinámico de entrega en curso; las instantáneas de configuración se leen y escriben por la familia de rutas Host.
- La entrada «Switchman» en la barra lateral de la página de inicio (el nombre se localiza según el idioma de la interfaz): un clic abre esta misma página de configuración como panel central; la entrada de ajustes original se conserva.
- `cordis.patch.yml` es de solo-inserción desde 1.11.16: el bundle no modifica ningún preset de fábrica — la doctrina self-first se inyecta en tiempo de ejecución como una sección estática del system prompt (`switchman:doctrine`, orden 10200, el hueco que ocupaba el persona suffix), de modo que alcanza a todas las sesiones, presets personalizados incluidos, y una actualización de DSH nunca puede romper la creación de sesiones. Las herramientas de Agent Teams en sí vienen del bundle de fábrica y se habilitan automáticamente al encender el modo equipo.

## Mantenimiento

- Desde 1.11.16 no hay nada que resincronizar tras una actualización de DSH: el bundle no lleva overrides de preset, así que los cambios en los presets de fábrica no pueden romperlo (el mantenimiento anterior a 1.11.16 — resincronizar las listas replicadas tras cada cambio de preset — se retira con ellos).
- Las líneas de protocolo (todas las etiquetas `[SWITCHMAN:*]`: LANG, POOLS, POOLS-FEEDBACK, POOLS-DIFF, WATERMARK, TEAMS, CONSTRAINTS, SKILLS, TRIM, PTC, PTC-LEDGER, VISION, HANDOVER, HANDOVER-REFRESH) están deliberadamente en inglés y son estables byte a byte — no las localices.
- `npm pack --dry-run` debe mantenerse en la forma auditada (89 archivos / ~771 kB empaquetados, ~2,4 MB descomprimido en la 1.16.0). `docs/` queda fuera del paquete (no está en `package.json files`), mientras que los 11 archivos README (el inglés más las 10 traducciones `README.*`) siempre viajan en el paquete de npm.
- **Cero dependencias en tiempo de ejecución — un invariante estricto.** Los paquetes del plano host (`@deepseek-ai/schemastery`, cordis, …) se declaran solo como `peerDependencies`, y el DSH en ejecución los satisface desde su propia copia. Una entrada `dependencies` común se instala físicamente en el espacio de trabajo del perfil (`<profile>/node_modules/…`), donde eclipsa la copia del host para cualquier otro plugin residente en el perfil — exactamente lo que tumbó el mercado de plugins de dshmarket mientras 1.7.0 llevaba schemastery como dependencia (dos instancias de schemastery en un proceso; los esquemas del mercado ya no coincidían con los del host). `scripts/validate.mjs` falla si vuelve a aparecer una entrada `dependencies`, de modo que instalar, actualizar o quitar dsh-switchman nunca toca lo que dshmarket o cualquier otro bundle comunitario resuelve en tiempo de ejecución.

## Agradecimientos

El diseño de plegado por niveles (T1/T2/T3) se inspiró en [billion-context](https://github.com/ranxianglei/billion-context) — gracias por publicar la idea como código abierto.

## Descargas

Todas las descargas de npm desde la primera publicación, acumuladas — dibujadas a partir de la [API oficial de descargas de npm](https://api.npmjs.org/) y actualizadas a diario por GitHub Actions ([script del gráfico](scripts/downloads-chart.mjs)):

![Descargas acumuladas de npm para dsh-switchman](docs/assets/downloads.svg)

## License

MIT
