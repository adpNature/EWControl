# Specs

Esta carpeta contiene las specs de EWControl: la especificación de cada funcionalidad antes de programarla.

El proceso que siguen y su relación con Clean Architecture, TDD y Docs as Code está descrito en [00-metodologia-y-calidad.md](../00-metodologia-y-calidad.md).

## Nomenclatura

Cada spec se nombra `NN-nombre-de-la-feature.md`, con `NN` correlativo según el orden de creación (`01`, `02`...). El número fija el orden del Índice y de implementación; no se reutilizan números de specs eliminadas ni se renumeran las existentes al añadir una nueva.

## Plantilla

```markdown
# Spec: <nombre de la feature>

## Contexto

Qué documento de arquitectura/modelo respalda esta spec, y por qué existe esta funcionalidad.

## Actor(es)

Quién la ejecuta (rol, servicio, o "Sistema" si es automática).

## Precondiciones

Qué debe cumplirse antes de que el flujo pueda empezar.

## Backend

### Flujo principal (Given/When/Then)

### Casos borde / errores (Given/When/Then)

### Contrato de entrada/salida

Referencia al endpoint/evento correspondiente en [11-api-rest.md](../11-api-rest.md) si aplica.

### Criterios de aceptación backend

Lista verificable, base de los tests TDD.

## Frontend

### Flujo principal (Given/When/Then, interacción de usuario)

### Casos borde / errores de UI

### Componentes/pantallas involucrados

Referencia a [08-frontend-dashboard.md](../08-frontend-dashboard.md) si aplica.

### Criterios de aceptación frontend

Lista verificable, base de los tests TDD.
```

Si una spec no tiene parte de frontend (por ejemplo, funcionalidad de fundación sin interfaz propia, como el Simulador), se omite la sección Frontend y se indica explícitamente al principio del documento.

## Índice

| Spec                                                                                         | Feature                                                                                                                                                                                   | Backend                   | Frontend                |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ----------------------- |
| [01-fundacion-entorno-demo.md](01-fundacion-entorno-demo.md)                                 | Creación de Company/User/Machine/Signals demo (seed)                                                                                                                                      | Sí                        | No (fundación)          |
| [02-simulador-generar-lectura.md](02-simulador-generar-lectura.md)                           | Generación periódica de lecturas simuladas                                                                                                                                                | Sí                        | No (fundación)          |
| [03-simulador-forzar-fallo.md](03-simulador-forzar-fallo.md)                                 | Forzar desconexión/calidad degradada en una máquina demo                                                                                                                                  | Sí                        | No (fundación)          |
| [04-simulador-seed-historico.md](04-simulador-seed-historico.md)                             | Pre-poblado de histórico al provisionar una máquina demo                                                                                                                                  | Sí                        | No (fundación)          |
| [05-auth-login.md](05-auth-login.md)                                                         | Autenticación de usuario (login)                                                                                                                                                          | Sí                        | Sí                      |
| [06-gestion-machines-signals.md](06-gestion-machines-signals.md)                             | Gestión de Machines y Signals (CRUD)                                                                                                                                                      | Sí                        | Sí                      |
| [07-dashboard-tiempo-real.md](07-dashboard-tiempo-real.md)                                   | Dashboard en tiempo real (Signal Engine, Realtime Cache, WebSocket)                                                                                                                       | Sí                        | Sí                      |
| [08-historicos.md](08-historicos.md)                                                         | Históricos (persistencia continua a InfluxDB, consulta por rango, widget CHART)                                                                                                           | Sí                        | Sí                      |
| [09-alarmas.md](09-alarmas.md)                                                               | Alarmas (`AlarmDefinition`/`AlarmState`, Alarm Engine, notificación web+email)                                                                                                            | Sí                        | Sí                      |
| [10-gestion-companies-users.md](10-gestion-companies-users.md)                               | Gestión de Companies y Users (SuperAdmin); cambio/recuperación de contraseña self-service                                                                                                 | Sí                        | Sí                      |
| [11-ack-alarmas.md](11-ack-alarmas.md)                                                       | Reconocimiento manual de alarmas (ACK)                                                                                                                                                    | Sí                        | Sí                      |
| [12-navegacion-shell.md](12-navegacion-shell.md)                                             | Navegación / Shell (Sidebar + Breadcrumbs)                                                                                                                                                | No (solo frontend)        | Sí                      |
| [13-motor-formulas-signal-engine.md](13-motor-formulas-signal-engine.md)                     | Motor de fórmulas del Signal Engine (Signals `FORMULA`)                                                                                                                                   | Sí                        | No (solo backend)       |
| [14-historicos-comparativas.md](14-historicos-comparativas.md)                               | Históricos — pantalla independiente y comparativas multi-Signal/Machine                                                                                                                   | Sí                        | Sí                      |
| [15-observabilidad-tecnica.md](15-observabilidad-tecnica.md)                                 | Observabilidad técnica (health checks, métricas, alerting de infraestructura)                                                                                                             | Sí                        | No (solo backend/infra) |
| [16-pulido-visual-frontend.md](16-pulido-visual-frontend.md)                                 | Pulido visual y UX (identidad de marca, botones, tablas, grid del Dashboard, tooltips/ejes de históricos)                                                                                 | No (solo frontend)        | Sí                      |
| [17-landing-page.md](17-landing-page.md)                                                     | Landing page pública (bienvenida), en `/`, con navegación scroll-to y CTA de login                                                                                                        | No (solo frontend)        | Sí                      |
| [18-integracion-opc-ua.md](18-integracion-opc-ua.md)                                         | Integración OPC UA real (`OpcUaProvider`, exploración de nodos, modalidad local en planta)                                                                                                | Sí                        | Sí                      |
| [19-rol-operador.md](19-rol-operador.md)                                                     | Rol `Operador`: ver la planta y reconocer alarmas sin configurar; permisos por rol en toda la API                                                                                         | Sí                        | Sí                      |
| [20-paquetes-escritura-opc-ua.md](20-paquetes-escritura-opc-ua.md)                           | Escritura en el PLC: variables escribibles, paquetes (recetas cerradas), ejecución y auditoría                                                                                            | Sí                        | Sí                      |
| [21-sincronizacion-variables-opc-ua.md](21-sincronizacion-variables-opc-ua.md)               | Sincronización de variables OPC UA de una carpeta: listado con tipo, identificador + etiqueta, guardado en el mapeo y aviso de cambios                                                    | Sí                        | Sí                      |
| [22-anadir-carpeta-opc-ua-desde-explorador.md](22-anadir-carpeta-opc-ua-desde-explorador.md) | Añadir al mapeo todas las variables de una carpeta desde el explorador de nodos de «Conexión»; los arrays ya no se añaden como variable suelta                                            | No (reutiliza la spec 21) | Sí                      |
| [23-categorias-variables-plc.md](23-categorias-variables-plc.md)                             | Categorías de variables del PLC: importar la exportación CSV de la GVL (categorías y subcategorías de sus comentarios), renombrarlas y usarlas para organizar las variables               | Sí                        | Sí                      |
| [24-conexion-opc-ua-estable.md](24-conexion-opc-ua-estable.md)                               | Conexión OPC UA estable: suscribir solo las variables de las Signals, MonitoredItems por lotes, freno de reconexiones y cierre limpio de sesiones                                         | Sí                        | No (solo backend)       |
| [25-recetas.md](25-recetas.md)                                                               | Recetas (CRUD + buscador): plantillas con un valor obligatorio para cada variable de «Programación para la receta», duplicar y marca «Activa». Sin comunicación con el PLC                | Sí                        | Sí                      |
| [26-receta-base.md](26-receta-base.md)                                                       | Receta base por Machine: qué variables aparecen o tienen valor fijo, nombre/unidad/rango/opciones de cada una y disposición del formulario de recetas en una cuadrícula de filas y anchos | Sí                        | Sí                      |
| [27-dimensiones-subrecetas.md](27-dimensiones-subrecetas.md)                                 | Dimensiones y subrecetas en la receta base: variables de bucle que repiten una dimensión (bobinados, capas), condiciones de visibilidad y valor cuando la variable está oculta            | Sí                        | Sí                      |

## Pendientes

Specs identificadas pero aún no redactadas — numeración tentativa, correlativa a partir de `28`.

- Carga de recetas en la máquina: escribir en el PLC la receta activa (`effectiveValues` de [27-dimensiones-subrecetas.md](27-dimensiones-subrecetas.md): dimensión 1 y cada subreceta por orden, porque el PLC tiene un único juego de variables de bobinado), con las variables de notificación (`xCmd…`) de «Comandos para la gestión de los datos de la receta» — continuación de [25-recetas.md](25-recetas.md), [26-receta-base.md](26-receta-base.md) y [27-dimensiones-subrecetas.md](27-dimensiones-subrecetas.md).
- Modalidad remota de OPC UA (Data Provider en el edge → Backend en la nube, mTLS, buffer local) — continuación de [18-integracion-opc-ua.md](18-integracion-opc-ua.md).
