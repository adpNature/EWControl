# 11. API REST

## Introducción

Este documento define el contrato de la API HTTP y WebSocket de EWControl: el punto de entrada único tanto para el Frontend (Angular) como para cualquier otro cliente futuro.

Hasta este documento, ninguna versión de la documentación definía un catálogo de endpoints. El Documento 3 (apartado "Relación con el resto de la documentación") referenciaba un "Documento 6 — API REST" que nunca llegó a existir con ese contenido; este documento lo sustituye. La corrección de esa referencia cruzada se aplica en el propio Documento 3.

El catálogo se apoya directamente en el modelo de dominio (Documento 3) y en la arquitectura en capas (Documento 2): cada endpoint es la puerta de entrada de un Adapter REST hacia un caso de uso de la capa de aplicación.

---

## Convenciones Globales

### Base URL y versionado

```
/api/v1/
```

Todo cambio incompatible de contrato incrementa la versión (`/api/v2/`); los cambios compatibles (nuevos campos opcionales, nuevos endpoints) no la incrementan.

### Formato

Request y response en JSON (`Content-Type: application/json`). No se usa ningún envoltorio tipo JSON:API.

### Paginación

Los endpoints de listado aceptan `?limit=&offset=` (por defecto `limit=20`, máximo `100`) y devuelven:

```json
{
  "data": [/* ... */],
  "total": 137,
  "limit": 20,
  "offset": 0
}
```

### Errores

Formato uniforme para cualquier error 4xx/5xx:

```json
{
  "code": "MACHINE_NOT_FOUND",
  "message": "No existe la máquina solicitada.",
  "details": null
}
```

`code` es estable y machine-readable (para que el frontend pueda reaccionar sin parsear `message`). `message` es legible por humanos. `details` es opcional, para errores de validación por campo.

### Validación de payloads

Todo DTO de entrada se valida con **`class-validator`** + **`class-transformer`**, a través de un `ValidationPipe` global (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`): es la combinación idiomática de NestJS, ya integrada en el framework sin dependencias adicionales, y `whitelist`/`forbidNonWhitelisted` rechazan automáticamente cualquier campo no declarado en el DTO, cerrando por defecto una vía de Mass Assignment (OWASP A04, Documento 6). Un payload que falle esta validación responde `400` con `details` listando el campo y la regla incumplida.

| HTTP status | Uso                                                    |
| ----------- | ------------------------------------------------------ |
| 400         | Payload inválido / mal formado                         |
| 401         | Falta token o token inválido/expirado                  |
| 403         | Token válido pero sin permiso sobre el recurso         |
| 404         | Recurso no encontrado (o perteneciente a otra Company) |
| 409         | Conflicto (ej. email duplicado)                        |
| 422         | Validación de negocio fallida                          |
| 500         | Error no controlado                                    |

### Autenticación

Todo endpoint requiere un JWT válido en `Authorization: Bearer <token>`, salvo los de `Auth` (login/refresh). El detalle del esquema JWT (algoritmo, expiración, refresh) está en [06-seguridad-global.md](06-seguridad-global.md).

### Aislamiento multiempresa

Todo endpoint que devuelva o modifique datos de negocio filtra automáticamente por el `company_id` del usuario autenticado, salvo que su rol sea `SuperAdmin` (Documento 6, apartado 6.7). Un `AdminCliente` nunca puede acceder, ni siquiera leer, un recurso de otra Company: la respuesta es `404`, no `403`, para no confirmar la existencia del recurso.

---

## Auth

Ver spec completa en [docs/specs/05-auth-login.md](specs/05-auth-login.md). El auto-servicio de recuperación de contraseña está catalogado aquí y especificado en [docs/specs/10-gestion-companies-users.md](specs/10-gestion-companies-users.md).

| Método | Ruta                           | Descripción                                                                                                                         |
| ------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/auth/login`           | Autentica con email/contraseña. Devuelve `accessToken` y `refreshToken`.                                                            |
| POST   | `/api/v1/auth/refresh`         | Cambia un `refreshToken` válido por un nuevo `accessToken` (y rota el `refreshToken`).                                              |
| POST   | `/api/v1/auth/logout`          | Invalida el `refreshToken` actual.                                                                                                  |
| POST   | `/api/v1/auth/forgot-password` | Solicita un enlace de recuperación de contraseña por email. Respuesta idéntica exista o no el email (evita enumeración, OWASP A07). |
| POST   | `/api/v1/auth/reset-password`  | Establece una nueva contraseña a partir de un token de recuperación de un solo uso.                                                 |

---

## Company

Solo accesible por `SuperAdmin` (una Company se crea al dar de alta un cliente, Documento 3 apartado 3.2.1). Ver spec completa en [docs/specs/10-gestion-companies-users.md](specs/10-gestion-companies-users.md). Un `Operador` ([docs/specs/19-rol-operador.md](specs/19-rol-operador.md)) solo puede usar `PATCH /api/v1/users/me/password`; el resto de rutas de esta sección le responde `403`, igual que cualquier otra operación de configuración.

| Método | Ruta                               | Descripción                                                                                                             |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/companies`                | Lista todas las Companies (activas e inactivas).                                                                        |
| GET    | `/api/v1/companies/:id`            | Detalle de una Company.                                                                                                 |
| POST   | `/api/v1/companies`                | Crea una Company.                                                                                                       |
| PATCH  | `/api/v1/companies/:id`            | Actualiza una Company.                                                                                                  |
| DELETE | `/api/v1/companies/:id`            | Baja lógica de una Company.                                                                                             |
| POST   | `/api/v1/companies/:id/reactivate` | Reactiva una Company dada de baja.                                                                                      |
| DELETE | `/api/v1/companies/:id/purge`      | Borrado físico e irreversible de la Company junto con sus Users, Machines, Signals, Dashboards e histórico en InfluxDB. |

---

## User

Ver spec completa en [docs/specs/10-gestion-companies-users.md](specs/10-gestion-companies-users.md).

| Método | Ruta                           | Descripción                                                                                       |
| ------ | ------------------------------ | ------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/users`                | Lista los Users de la Company del usuario autenticado, activos e inactivos (`SuperAdmin`: todos). |
| GET    | `/api/v1/users/:id`            | Detalle de un User (activo o inactivo).                                                           |
| POST   | `/api/v1/users`                | Crea un User dentro de la Company (rol `AdminCliente`, `Operador` o `SuperAdmin`).                |
| PATCH  | `/api/v1/users/:id`            | Actualiza un User.                                                                                |
| DELETE | `/api/v1/users/:id`            | Baja lógica de un User (invalida sus refresh tokens, Documento 6).                                |
| POST   | `/api/v1/users/:id/reactivate` | Reactiva un User dado de baja.                                                                    |
| PATCH  | `/api/v1/users/me/password`    | Cambia la contraseña del propio usuario autenticado (requiere la contraseña actual).              |

---

## Machine

| Método | Ruta                   | Descripción                       |
| ------ | ---------------------- | --------------------------------- |
| GET    | `/api/v1/machines`     | Lista las Machines de la Company. |
| GET    | `/api/v1/machines/:id` | Detalle de una Machine.           |
| POST   | `/api/v1/machines`     | Crea una Machine.                 |
| PATCH  | `/api/v1/machines/:id` | Actualiza una Machine.            |
| DELETE | `/api/v1/machines/:id` | Baja lógica de una Machine.       |

---

## MachineConnection

Se gestiona siempre en el contexto de su Machine (Documento 3: relación 1 a 1).

| Método | Ruta                                     | Descripción                                                                                                                   |
| ------ | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/machines/:machineId/connection` | Configuración de conexión de la Machine.                                                                                      |
| PUT    | `/api/v1/machines/:machineId/connection` | Reemplaza `ProviderType` + `ConnectionConfig` de la Machine (ej. pasar de `Simulator` a `OpcUa`, Documento 10 apartado 10.7). |

### Prueba de conexión y exploración OPC UA

[docs/specs/18-integracion-opc-ua.md](specs/18-integracion-opc-ua.md). Sesiones OPC UA anónimas, efímeras y de solo lectura contra el `endpointUrl` del cuerpo, que puede no estar guardado todavía. Son `POST` para que el endpoint no viaje en la URL ni en los logs de acceso.

| Método | Ruta                                                  | Descripción                                                                                                                                                       |
| ------ | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/machines/:machineId/connection/opcua/test`   | Body `{ "endpointUrl": "opc.tcp://…" }`. `200 { "reachable": true }` o `200 { "reachable": false, "reason": "UNREACHABLE" \| "TIMEOUT" \| "SECURITY_REJECTED" }`. |
| POST   | `/api/v1/machines/:machineId/connection/opcua/browse` | Body `{ "endpointUrl": "opc.tcp://…", "nodeId"?: "…" }`. Hijos directos del nodo (sin `nodeId`, de `ObjectsFolder`): `200 { "nodes": [...] }`.                    |

Cada nodo de `browse` tiene la forma `{ nodeId, browseName, displayName, nodeClass, dataType?, hasChildren }`; `dataType` solo aparece en nodos `Variable`. En una `Variable`, `hasChildren` se deduce de su tipo: es `false` solo en los escalares de tipo básico, y `true` en arrays y estructuras aunque luego no tengan hijos (spec 18, criterio backend 6).

Errores específicos de `MachineConnection` desde la spec 18:

| Código                       | HTTP | Cuándo                                                                                                      |
| ---------------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `INVALID_CONNECTION_CONFIG`  | 400  | `PUT` con una `ConnectionConfig` OPC UA que no cumple la forma del Documento 3, apartado 3.2.4.             |
| `INVALID_ENDPOINT_URL`       | 400  | `test`/`browse` con un endpoint que no es `opc.tcp://host[:puerto]`.                                        |
| `OPCUA_INVALID_NODE_ID`      | 400  | `browse` con un `nodeId` mal formado o inexistente en el servidor.                                          |
| `OPCUA_ENDPOINT_NOT_ALLOWED` | 422  | El host del endpoint está fuera de `OPCUA_ALLOWED_HOSTS` (anti-SSRF, Documento 6, apartado 6.10).           |
| `PROVIDER_NOT_SUPPORTED`     | 422  | `PUT` con `providerType` `Mqtt` o `ModbusTcp`.                                                              |
| `OPCUA_ENDPOINT_UNREACHABLE` | 502  | `browse` sin respuesta del servidor OPC UA (el detalle técnico solo va al log del Backend, nunca a la API). |

### Sincronización de variables OPC UA

[docs/specs/21-sincronizacion-variables-opc-ua.md](specs/21-sincronizacion-variables-opc-ua.md). Solo `AdminCliente` y `SuperAdmin`. Usan siempre el `endpointUrl` **guardado** de la Machine, nunca uno recibido en la petición, sometido a `OPCUA_ALLOWED_HOSTS`.

| Método | Ruta                                                          | Descripción                                                                                                                                                                                                                                                                  |
| ------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/machines/:machineId/connection/opcua/variables/sync` | Body `{ "rootNodeId": "…" }`. Recorre la carpeta (límites: 2000 variables, profundidad 8, 60 s) y compara con el `nodeMapping`. Solo lectura. `200 { rootNodeId, syncedAt, summary, variables, removed, skipped }`.                                                          |
| PUT    | `/api/v1/machines/:machineId/connection/opcua/variables`      | Body `{ "rootNodeId": "…", "variables": [{ nodeId, signalVariableName, label?, dataType }], "remove"?: [nodeId] }`. Fusiona por `nodeId` con el `nodeMapping`, sin tocar el resto, guarda `variableSyncRootNodeId` y reinicia el provider. `200` con la `MachineConnection`. |

- `variables[]` de `sync` tiene la forma `{ nodeId, path, dataType, plcWritable, status: "new" | "unchanged" | "typeChanged", saved: { signalVariableName, label, dataType } | null }`.
- `removed[]` son las entradas guardadas que el servidor confirma inexistentes: `{ nodeId, signalVariableName, label, dataType }`.
- `skipped[]` son las variables no mapeables: `{ nodeId, path, dataType, valueRank, arrayDimensions, reason: "nonScalar" | "unsupportedType" }`.
- `summary` = `{ total, new, unchanged, typeChanged, removed, skipped, byDataType }`.
- `PUT .../connection` acepta y conserva `variableSyncRootNodeId` y `nodeMapping[].label`.

Errores específicos de la sincronización:

| Código                      | HTTP | Cuándo                                                                                                                                                                                             |
| --------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MACHINE_NOT_OPCUA`         | 409  | La Machine no tiene una conexión `OpcUa`.                                                                                                                                                          |
| `OPCUA_VARIABLE_IN_USE`     | 409  | El guardado renombra o quita variables que usan Signals o paquetes de escritura activos. `details.variables = [{ signalVariableName, usedBy: [{ kind: "Signal" \| "WritePackage", id, name }] }]`. |
| `OPCUA_SYNC_TOO_MANY_NODES` | 422  | La carpeta tiene más de 2000 variables. `details.maxVariables`.                                                                                                                                    |
| `OPCUA_MAPPING_LIMIT`       | 422  | Tras guardar, el `nodeMapping` superaría las 500 entradas. `details = { resultingEntries, maxEntries }`.                                                                                           |
| `OPCUA_SYNC_TIMEOUT`        | 504  | El recorrido de la carpeta supera los 60 s.                                                                                                                                                        |

`OPCUA_INVALID_NODE_ID` (400), `OPCUA_ENDPOINT_NOT_ALLOWED` (422), `OPCUA_ENDPOINT_UNREACHABLE` (502) e `INVALID_CONNECTION_CONFIG` (400) se aplican igual que en la spec 18.

### Categorías de variables

[docs/specs/23-categorias-variables-plc.md](specs/23-categorias-variables-plc.md). Solo `AdminCliente` y `SuperAdmin`, con tenencia de la Machine. Organizan las variables del PLC; no cambian qué se lee ni qué se puede usar en Signals.

| Método | Ruta                                                     | Descripción                                                                                                                                                                                                                                                                                                                              |
| ------ | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/machines/:machineId/variable-categories`        | `200 { categories: [{ id, parentId, name, position, variableCount }], variables: [{ nodeId, categoryId, comment, position }] }`. `variableCount` de una categoría raíz incluye las de sus subcategorías.                                                                                                                                 |
| POST   | `/api/v1/machines/:machineId/variable-categories/import` | Body `{ "rootNodeId": "…", "csv": "…" }` (exportación CSV de la GVL de CODESYS, máx. 90.000 caracteres). Sustituye en una transacción todas las categorías y el catálogo de la Machine. Cada variable se identifica como `<rootNodeId>.<Name>`. `200 { categories, subcategories, variables, categorized, uncategorized, withComment }`. |
| PATCH  | `/api/v1/machines/:machineId/variable-categories/:id`    | Body `{ "name": "…" }` (1–120 caracteres, se recorta). `200` con la categoría.                                                                                                                                                                                                                                                           |

| Código                           | HTTP | Cuándo                                                                                                                                                                                                                |
| -------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_GVL_EXPORT`             | 400  | CSV sin columnas `Name`/`Comment`, sin variables, con comillas sin cerrar, con nombres no válidos o repetidos, o por encima de 5000 variables / 300 categorías; carpeta vacía. `details.reason`. No se modifica nada. |
| `INVALID_VARIABLE_CATEGORY_NAME` | 400  | Nombre vacío o de más de 120 caracteres.                                                                                                                                                                              |
| `VARIABLE_CATEGORY_NOT_FOUND`    | 404  | La categoría no existe o no es de esa Machine.                                                                                                                                                                        |
| `VARIABLE_CATEGORY_NAME_TAKEN`   | 409  | Otra categoría del mismo padre ya tiene ese nombre (sin distinguir mayúsculas).                                                                                                                                       |

`MACHINE_NOT_FOUND` (404) y `MACHINE_INACTIVE` (422, al importar o renombrar) se aplican como en el resto de endpoints de Machine.

### Endpoints de control del Simulador

Solo aplicables cuando `ProviderType = Simulator` (Documento 10). Devuelven `422` si la Machine usa otro proveedor.

| Método | Ruta                                                     | Descripción                                                                                                                       |
| ------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/v1/machines/:machineId/simulator/force-disconnect` | Fuerza una desconexión simulada (Documento 10, apartado 10.5).                                                                    |
| POST   | `/api/v1/machines/:machineId/simulator/reconnect`        | Revierte la desconexión forzada.                                                                                                  |
| POST   | `/api/v1/machines/:machineId/simulator/force-quality`    | Body: `{ "signalId": "...", "quality": "BAD" \| "UNCERTAIN", "durationTicks": 10 }`. Degrada la calidad de una Signal N lecturas. |
| POST   | `/api/v1/machines/:machineId/simulator/seed-history`     | Dispara el pre-poblado de histórico (Documento 10, apartado 10.6) para esta Machine.                                              |

---

## Signal

| Método | Ruta                                              | Descripción                                                                                                               |
| ------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/machines/:machineId/signals`             | Lista las Signals de una Machine.                                                                                         |
| GET    | `/api/v1/machines/:machineId/signals/:id`         | Detalle de una Signal.                                                                                                    |
| POST   | `/api/v1/machines/:machineId/signals`             | Crea una Signal (`SignalType`: `DIRECT` o `FORMULA`, Documento 3 apartado 3.2.5).                                         |
| PATCH  | `/api/v1/machines/:machineId/signals/:id`         | Actualiza una Signal.                                                                                                     |
| DELETE | `/api/v1/machines/:machineId/signals/:id`         | Elimina una Signal.                                                                                                       |
| GET    | `/api/v1/machines/:machineId/signals/:id/value`   | Valor actual desde la Realtime Cache (Documento 2, apartado 2.6).                                                         |
| GET    | `/api/v1/machines/:machineId/signals/:id/history` | Histórico. Query: `from`, `to` (ISO 8601), `resolution` opcional (`raw`, `minute`, `hour`, `day`, `month` — Documento 4). |

Respuesta de `GET .../history` (spec 08, [08-historicos.md](specs/08-historicos.md)): `200` con `{ "signalId": string, "resolution": string, "points": [{ "timestamp": string, "value": number }] }`. Si se omite `resolution`, el Backend la infiere del span `to - from` (Documento 4 §4.3, Documento 8 §8.7: el Frontend nunca elige la resolución); si se indica explícitamente, se respeta tal cual. Sin datos en el rango (Signal `FORMULA`, sin histórico habilitado, o rango vacío) responde `200` con `points: []`, nunca un error.

---

## AlarmDefinition

| Método | Ruta                                          | Descripción                                                                                    |
| ------ | --------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/signals/:signalId/alarm-definitions` | Lista las reglas de alarma de una Signal.                                                      |
| POST   | `/api/v1/signals/:signalId/alarm-definitions` | Crea una regla (operador, umbral, `AlarmPriority`).                                            |
| PATCH  | `/api/v1/alarm-definitions/:id`               | Actualiza una regla.                                                                           |
| DELETE | `/api/v1/alarm-definitions/:id`               | Desactiva una regla (Documento 3, Regla 3: una regla desactivada no genera nuevos AlarmState). |

---

## AlarmState

Su ciclo de vida (`status`/`activatedAt`/`resolvedAt`) únicamente lo crea o modifica el Alarm Engine (Documento 3, apartado 3.2.7, Regla 1); el único endpoint de escritura es el reconocimiento manual (ACK, spec 11), que no altera ese ciclo de vida.

| Método | Ruta                           | Descripción                                                                                                 |
| ------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/alarm-states`         | Lista alarmas de la Company. Query: `status` (`ACTIVE`/`INACTIVE`), `machineId`, `priority`.                |
| GET    | `/api/v1/alarm-states/:id`     | Detalle de un AlarmState, incluyendo histórico de activaciones de su AlarmDefinition.                       |
| POST   | `/api/v1/alarm-states/:id/ack` | Reconoce manualmente la alarma (ACK): fija `ackedAt`/`ackedByUserId`/`ackedByEmail`. Idempotente (spec 11). |

---

## WritePackage

[docs/specs/20-paquetes-escritura-opc-ua.md](specs/20-paquetes-escritura-opc-ua.md). Paquetes de escritura OPC UA: listas fijas de pares variable → valor que se escriben en el PLC de la Machine con una sola petición `Write`. Solo pueden usar variables del `nodeMapping` marcadas `writable` (Documento 3, apartado 3.2.4).

| Método | Ruta                                                        | Roles                    | Descripción                                                                                                           |
| ------ | ----------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/machines/:machineId/write-packages`                | Los tres                 | `200 { "providerType", "connected", "packages": [...] }`: paquetes activos y si la Machine admite escribir ahora.     |
| GET    | `/api/v1/machines/:machineId/write-packages/:id`            | Los tres                 | Detalle de un paquete activo.                                                                                         |
| POST   | `/api/v1/machines/:machineId/write-packages`                | AdminCliente, SuperAdmin | Body `{ "name", "description"?, "items": [{ "signalVariableName", "value" }] }` (1 a 50). `201` con el paquete.       |
| PATCH  | `/api/v1/machines/:machineId/write-packages/:id`            | AdminCliente, SuperAdmin | Actualiza nombre, descripción o `items`, con la misma validación.                                                     |
| DELETE | `/api/v1/machines/:machineId/write-packages/:id`            | AdminCliente, SuperAdmin | Baja lógica (`204`). El historial de ejecuciones se conserva.                                                         |
| POST   | `/api/v1/machines/:machineId/write-packages/:id/execute`    | Los tres                 | Cuerpo vacío: escribe lo guardado en el paquete. `200` con la ejecución (`status`, `reason`, resultado por elemento). |
| GET    | `/api/v1/machines/:machineId/write-packages/:id/executions` | Los tres                 | Historial paginado del paquete, más recientes primero. Solo lectura.                                                  |

Una ejecución tiene la forma `{ id, packageId, machineId, userEmail, executedAt, status, reason, items: [{ signalVariableName, nodeId, value, statusCode }] }`:

- `status`: `SUCCESS`, `PARTIAL` (el servidor rechazó algún valor) o `FAILED`.
- `reason`: `null` si se llegó a escribir. Si no, `PROVIDER_NOT_SUPPORTED`, `WRITE_PACKAGE_OUTDATED`, `MACHINE_NOT_CONNECTED`, `WRITE_IN_PROGRESS` o `TIMEOUT`.
- `statusCode`: el nombre del `StatusCode` OPC UA de cada valor (`Good`, `BadTypeMismatch`…), o `NOT_SENT` si no llegó a enviarse.

Un timeout de la escritura no es un error de la petición: responde `200` con `status: FAILED` y `reason: TIMEOUT`, porque algún valor pudo escribirse. Las ejecuciones rechazadas antes de escribir también quedan en el historial.

| Código                     | HTTP | Cuándo                                                                                                        |
| -------------------------- | ---- | ------------------------------------------------------------------------------------------------------------- |
| `INVALID_WRITE_PACKAGE`    | 400  | Valor fuera de tipo o límites, variable no escribible o repetida. `details: { index, reason }`.               |
| `MACHINE_NOT_FOUND`        | 404  | Machine inexistente o de otra Company.                                                                        |
| `WRITE_PACKAGE_NOT_FOUND`  | 404  | Paquete inexistente, dado de baja o de otra Machine.                                                          |
| `WRITE_PACKAGE_NAME_TAKEN` | 409  | Ya hay otro paquete activo con ese nombre en la Machine.                                                      |
| `WRITE_PACKAGE_OUTDATED`   | 409  | Al ejecutar, la configuración actual de la conexión ya no admite algún valor del paquete. No se escribe nada. |
| `MACHINE_NOT_CONNECTED`    | 409  | El provider OPC UA de la Machine no tiene sesión con el PLC. No se escribe nada.                              |
| `WRITE_IN_PROGRESS`        | 409  | Ya hay una ejecución en curso en esa Machine. No se encola.                                                   |
| `PROVIDER_NOT_SUPPORTED`   | 422  | La Machine no es `OpcUa` (p. ej. `Simulator`).                                                                |

---

## Recipe

Recetas de una Machine ([docs/specs/25-recetas.md](specs/25-recetas.md)): plantillas con un valor para cada variable de la categoría «Programación para la receta» (sus **variables de receta**) que la receta base deja editable ([docs/specs/26-receta-base.md](specs/26-receta-base.md)). Con dimensiones ([docs/specs/27-dimensiones-subrecetas.md](specs/27-dimensiones-subrecetas.md)), `values` lleva la dimensión 1 y `subrecipes` el árbol de subrecetas `[{ values, subrecipes }]`; las rutas (`path`) son índices desde la raíz (`[]` la receta, `[1, 0]` la primera subreceta de la segunda). Solo viven en PostgreSQL: ninguna ruta lee ni escribe en el PLC. Las rutas de recetas son de los tres roles, también el `Operador`; las de la receta base, solo de `AdminCliente`/`SuperAdmin`.

| Método | Ruta                                                       | Roles                    | Descripción                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------ | ---------------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/machines/:machineId/recipe-variables`             | Los tres                 | `200 { "category": { id, name } \| null, "variables": [...], "dimensions", "layouts", "excludedCount", "hiddenCount", "isTemplateValid" }`. Solo las variables visibles (editables y fijas visibles), en el orden de la GVL, con `mode`, `label`, `helpText`, `unit`, `decimals`, `min`/`max`/`minLength`/`maxLength` efectivos, `booleanLabels`, `options`, `defaultValue`, `fixedValue` (solo fijas visibles), `dimension`, `repeatsDimension` y `conditionGroups`. `dimensions`: `[{ number, name, titleVariable, repeatVariable }]`; `layouts`: `[{ dimension, rows }]`. |
| GET    | `/api/v1/machines/:machineId/recipes`                      | Los tres                 | Listado paginado (`?limit=&offset=`) con `?search=` (título o descripción, sin mayúsculas ni tildes, hasta 100 caracteres). Primero la activa. Cada fila: `id, title, description, isActivated, activatedAt, isComplete, updatedAt, updatedByEmail`.                                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/v1/machines/:machineId/recipes`                      | Los tres                 | Body `{ "title", "description"?, "values": [{ "signalVariableName", "value" }], "subrecipes"?: [{ "values", "subrecipes"? }] }` con un valor para **cada** variable editable visible de cada nivel y tantas subrecetas como pide cada bucle (como mucho 4 niveles, 50 por nivel y 500 en total). Los valores de variables ocultas por condición se descartan sin error. `201` con la receta.                                                                                                                                                                                 |
| GET    | `/api/v1/machines/:machineId/recipes/:recipeId`            | Los tres                 | La receta con `values` y `subrecipes` vigentes, `isComplete`, `missingVariables: [{ path, signalVariableName }]`, `staleValues: [{ path, signalVariableName, value, reason, expected?, actual? }]` (`reason` de regla o `SUBRECIPE_COUNT_MISMATCH`), `ignoredValues: [{ path, signalVariableName, value, reason: NOT_EDITABLE \| HIDDEN_BY_CONDITION }]` y `effectiveValues: { values: [{ signalVariableName, value, source: RECIPE \| FIXED \| WHEN_HIDDEN }], subrecipes: [{ title, values, subrecipes }] }` (`null` si no está completa o la receta base no es válida).   |
| PUT    | `/api/v1/machines/:machineId/recipes/:recipeId`            | Los tres                 | Body como en `POST` más la `version` leída. Sustituye el contenido y sube la versión.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| DELETE | `/api/v1/machines/:machineId/recipes/:recipeId`            | Los tres                 | Borrado físico (`204`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| POST   | `/api/v1/machines/:machineId/recipes/:recipeId/activate`   | Los tres                 | Marca la receta como activa y desmarca la anterior de la Machine. Solo una marca: no se envía nada a la máquina. `200` con la receta.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| POST   | `/api/v1/machines/:machineId/recipes/:recipeId/deactivate` | Los tres                 | Quita la marca. `200` con la receta.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET    | `/api/v1/machines/:machineId/recipe-template`              | AdminCliente, SuperAdmin | La receta base en vigor (o la por defecto, con `isDefault: true` y `version: 0`): cada variable de receta con `dataType`, `comment`, `mappingMin`/`mappingMax`, `isUnconfigured`, sugerencias leídas del comentario, `conditionCandidates` (variables a las que puede referirse una condición suya) y su `config`; `dimensions`, `layouts`, `removedVariables` y `staleConfig`.                                                                                                                                                                                              |
| PUT    | `/api/v1/machines/:machineId/recipe-template`              | AdminCliente, SuperAdmin | Body `{ "variables": [{ signalVariableName, mode, ...config, dimension?, repeatsDimension?, conditionGroups?, valueWhenHidden? }], "dimensions"?: [{ number, name, titleVariable? }], "layouts": [{ dimension, rows }], "version" }` con una configuración para cada variable de receta. `conditionGroups`: `[{ conditions: [{ signalVariableName, operator, value }] }]`, Y dentro de un grupo y O entre grupos (spec 27). `200` con la receta base. No modifica ninguna receta.                                                                                            |
| POST   | `/api/v1/machines/:machineId/recipe-template/impact`       | AdminCliente, SuperAdmin | Mismo body sin `version`. Sin guardar nada, `200 { recipesBecomingIncomplete, activeRecipeBecomingIncomplete, examples }`.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

| Código                           | HTTP | Cuándo                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INVALID_RECIPE_VALUES`          | 400  | `details: [{ path, signalVariableName?, reason, min?, max?, minLength?, maxLength?, expected?, actual? }]` con `reason` `MISSING`, `NOT_A_RECIPE_VARIABLE`, `NOT_EDITABLE`, `WRONG_DIMENSION`, `DUPLICATED`, `TYPE_MISMATCH`, `OUT_OF_RANGE`, `NOT_AN_OPTION`, `TOO_MANY_DECIMALS`, `INVALID_LENGTH`, `SUBRECIPE_COUNT_MISMATCH`, `UNEXPECTED_SUBRECIPES` o `TOO_MANY_SUBRECIPES`. |
| `INVALID_RECIPE_TEMPLATE`        | 400  | `details` con todos los problemas: por variable `{ signalVariableName, field?, reason, rangeReason?, valueReason?, repeatReason?, group?, condition?, conditionReason?, cycle? }`, por dimensión `{ dimension, reason }` y por disposición `{ dimension, row?, item?, signalVariableName?, reason }` (ver las specs 26 y 27).                                                      |
| `MACHINE_NOT_FOUND`              | 404  | Machine inexistente, inactiva o de otra Company.                                                                                                                                                                                                                                                                                                                                   |
| `RECIPE_NOT_FOUND`               | 404  | Receta inexistente o de otra Machine.                                                                                                                                                                                                                                                                                                                                              |
| `RECIPE_TITLE_TAKEN`             | 409  | Otra receta de la Machine tiene el mismo título sin distinguir mayúsculas ni tildes.                                                                                                                                                                                                                                                                                               |
| `RECIPE_MODIFIED`                | 409  | La `version` enviada ya no es la vigente (edición simultánea). No se sobrescribe nada.                                                                                                                                                                                                                                                                                             |
| `RECIPE_INCOMPLETE`              | 409  | Se intenta activar una receta a la que le falta algún valor o tiene valores que ya no valen.                                                                                                                                                                                                                                                                                       |
| `RECIPE_LIMIT_REACHED`           | 409  | La Machine ya tiene 500 recetas.                                                                                                                                                                                                                                                                                                                                                   |
| `RECIPE_VARIABLES_NOT_AVAILABLE` | 409  | Crear o editar una receta, o guardar o calcular el impacto de la receta base, en una Machine sin la categoría «Programación para la receta» o sin variables de receta mapeadas.                                                                                                                                                                                                    |
| `RECIPE_TEMPLATE_MODIFIED`       | 409  | La `version` de la receta base enviada ya no es la vigente. No se sobrescribe nada.                                                                                                                                                                                                                                                                                                |
| `RECIPE_TEMPLATE_INVALID`        | 409  | Se intenta activar una receta y la receta base tiene valores fijos, variables de bucle, valores cuando está oculta o dimensiones que ya no son válidos.                                                                                                                                                                                                                            |

---

## Dashboard / DashboardWidget

| Método | Ruta                                       | Descripción                                                                     |
| ------ | ------------------------------------------ | ------------------------------------------------------------------------------- |
| GET    | `/api/v1/dashboards`                       | Lista los Dashboards de la Company.                                             |
| GET    | `/api/v1/dashboards/:id`                   | Detalle de un Dashboard, con sus widgets.                                       |
| POST   | `/api/v1/dashboards`                       | Crea un Dashboard.                                                              |
| PATCH  | `/api/v1/dashboards/:id`                   | Renombra / reordena un Dashboard.                                               |
| DELETE | `/api/v1/dashboards/:id`                   | Elimina un Dashboard.                                                           |
| POST   | `/api/v1/dashboards/:id/widgets`           | Añade un DashboardWidget (`WidgetType`, `WidgetConfig`, Signals referenciadas). |
| PATCH  | `/api/v1/dashboards/:id/widgets/:widgetId` | Actualiza un widget.                                                            |
| DELETE | `/api/v1/dashboards/:id/widgets/:widgetId` | Elimina un widget.                                                              |

El widget `PACKAGE` ([docs/specs/20-paquetes-escritura-opc-ua.md](specs/20-paquetes-escritura-opc-ua.md)) no referencia Signals: lleva `signalIds: []` y `config: { "machineId", "writePackageId" }`. Si el paquete no existe, está dado de baja o no es de esa Machine, crear o editar el widget responde `422 WRITE_PACKAGE_NOT_FOUND`.

---

## WebSocket

Canal: `wss://.../api/v1/realtime` (namespace de Socket.IO, [07-dashboard-tiempo-real.md](specs/07-dashboard-tiempo-real.md)). El cliente autentica el handshake enviando el `accessToken` JWT (mismo token que en REST) en el objeto `auth` del handshake de Socket.IO (`io(url, { auth: { token } })`), con fallback a query param `?token=`; una conexión sin token válido se rechaza al conectar.

Tras conectar, el cliente recibe únicamente eventos de Machines/Signals de su propia Company (mismo aislamiento multiempresa que en REST).

Eventos publicados por el backend (ya descritos como eventos internos en Documento 2, apartado "Sistema de Eventos"; aquí se formalizan como contrato público hacia el Frontend):

| Evento                | Payload                                                                               | Descripción                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SignalUpdated`       | `{ signalId, machineId, value, quality, timestamp, correlationId }`                   | Una Signal ha sido actualizada en la Realtime Cache. `correlationId` permite trazar el dato hasta su origen en el Data Provider (spec 15, Documento 7, apartado 7.6). |
| `MachineConnected`    | `{ machineId, timestamp }`                                                            | La máquina ha establecido conexión.                                                                                                                                   |
| `MachineDisconnected` | `{ machineId, timestamp }`                                                            | La máquina ha perdido la comunicación.                                                                                                                                |
| `AlarmTriggered`      | `{ alarmStateId, alarmDefinitionId, signalId, priority, timestamp }`                  | Se ha activado una alarma.                                                                                                                                            |
| `AlarmCleared`        | `{ alarmStateId, alarmDefinitionId, signalId, timestamp }`                            | Una alarma ha vuelto a estado normal.                                                                                                                                 |
| `AlarmAcked`          | `{ alarmStateId, alarmDefinitionId, signalId, ackedByUserId, ackedByEmail, ackedAt }` | Una alarma ha sido reconocida manualmente (ACK, spec 11).                                                                                                             |

El cliente no publica eventos de negocio por WebSocket: toda escritura se hace vía REST. El WebSocket es unidireccional (servidor → cliente).

---

## Decisión Arquitectónica

El catálogo cubre el CRUD completo de las nueve entidades del dominio (Documento 3) más los endpoints de control específicos del Simulador (Documento 10), incluyendo `Dashboard`/`DashboardWidget` aunque el Frontend que los consume se desarrolle como features verticales incrementales (Documento 0). Definir ya esta API evita tener que rediseñar contratos cuando cada feature vertical llegue a su turno de implementación.
