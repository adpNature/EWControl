# Spec: Dimensiones, subrecetas y visibilidad condicional en la receta base

## Contexto

La receta base ([26-receta-base.md](26-receta-base.md)) trata cada receta como una lista plana: un valor por variable editable. En la bobinadora real una receta describe **varios bobinados**. La variable `iNumBobinados` dice cuántos hay y, para cada uno, el operario programa el mismo juego de variables (`sNombreBobinado`, `rEspiras`, `rPosicionInicial`, `rTopeDerecho`…). Además, qué variables tienen sentido depende de otras: las espiras solo con un tipo de bobinado concreto, los tramos de piramidal solo con `xPiramidal` activado. La spec 26 dejó fuera esa **visibilidad condicional**.

Esta spec añade a la receta base:

- la **dimensión** de cada variable (1 a 4). La dimensión 1 es la receta en sí; las demás son **subrecetas**;
- una **variable de bucle** por dimensión, cuyo valor dice cuántas subrecetas tiene la dimensión siguiente. Se anidan en árbol: cada bobinado puede tener su propio número de capas;
- **condiciones** que muestran u ocultan una variable según el valor de otras de su misma dimensión o de dimensiones anteriores, con el **valor que se usará cuando esté oculta**.

**Cómo encaja con el PLC.** Las 53 variables de «Programación para la receta» son escalares: el PLC tiene un único juego de variables de bobinado. EWControl guarda un juego de valores por subreceta para las mismas variables. La spec de carga en la máquina tendrá que enviarlos subreceta a subreceta; esta spec solo deja definido qué valores tiene cada una (ver «Lo que llega a la receta activa»).

**Lo que esta spec no hace:**

- **No se comunica con el PLC**, igual que las specs 25 y 26.
- **No crea variables.** Si una condición necesita una variable que no existe en la GVL (p. ej. el tipo de bobinado), hay que añadirla en el PLC y volver a importar las categorías (spec 23).

## Actor(es)

- `AdminCliente` (Machines de su Company) y `SuperAdmin` (cualquiera): configuran dimensiones, bucles y condiciones en la receta base.
- `SuperAdmin`, `AdminCliente` y `Operador`: crean y editan recetas con subrecetas.

## Precondiciones

- Las de las specs 25 y 26.

## Modelo

### Receta base

**Campos nuevos en la configuración de una variable** (spec 26, «Configuración de una variable»):

| Campo              | Tipos   | Modos                       | Regla                                                                                                                                                                                       |
| ------------------ | ------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dimension`        | Todos   | Todos                       | Entero de 1 a 4. Por defecto 1.                                                                                                                                                             |
| `repeatsDimension` | Enteros | `EDITABLE`, `FIXED_VISIBLE` | `true` la convierte en la variable de bucle de su dimensión: su valor es el número de subrecetas de la dimensión siguiente. Como mucho una por dimensión. No puede tener `conditionGroups`. |
| `conditionGroups`  | Todos   | `EDITABLE`, `FIXED_VISIBLE` | De 1 a 5 grupos de 1 a 10 condiciones (ver «Condiciones»). Sin grupos, la variable se ve siempre.                                                                                           |
| `valueWhenHidden`  | Todos   | `EDITABLE`, `FIXED_VISIBLE` | **Obligatorio** si hay `conditionGroups`; prohibido si no. Cumple las reglas efectivas. Es el valor que llega a la receta activa cuando la variable está oculta.                            |

**Variable de bucle.** Su rango efectivo debe estar entre 1 y 50: en `EDITABLE`, `min ≥ 1` y `max ≤ 50` son obligatorios; en `FIXED_VISIBLE`, el `fixedValue` está entre 1 y 50 (todas las recetas tienen el mismo número de subrecetas).

**Condiciones.** Una variable con `conditionGroups` se ve si **se cumple al menos un grupo**, y un grupo se cumple si **se cumplen todas sus condiciones**. Es decir: Y dentro de cada grupo, O entre grupos. Con un solo grupo, todas sus condiciones deben cumplirse.

Cada condición es `{ signalVariableName, operator, value }`:

| `operator`               | Tipos de la variable referida              | `value`                                                     |
| ------------------------ | ------------------------------------------ | ----------------------------------------------------------- |
| `EQUALS`, `NOT_EQUALS`   | Todos                                      | Un valor válido para la variable referida                   |
| `IN`, `NOT_IN`           | `Boolean`, enteros con `options`, `String` | Lista de 1 a 50 valores válidos para la variable referida   |
| `GT`, `GTE`, `LT`, `LTE` | Enteros y reales                           | Un número dentro del rango efectivo de la variable referida |

**Varias condiciones a la vez.** Una variable puede depender de varias variables a la vez, por ejemplo de un desplegable y de un `Boolean`, y una misma variable puede condicionar a muchas otras. Para «cualquiera de estas opciones» de un mismo desplegable basta `IN`; para alternativas entre variables distintas se usan varios grupos:

```json
"conditionGroups": [
  {
    "conditions": [
      { "signalVariableName": "iTipoBobinado", "operator": "IN", "value": [1, 2] },
      { "signalVariableName": "xPiramidal", "operator": "EQUALS", "value": true }
    ]
  },
  {
    "conditions": [{ "signalVariableName": "xOrtociclico", "operator": "EQUALS", "value": true }]
  }
]
```

(«se ve si el tipo de bobinado es B o C **y** el piramidal está activado, **o** si el ortocíclico está activado»).

- La variable referida es de la **misma dimensión o de una anterior**, y está en modo `EDITABLE` o `FIXED_VISIBLE` (su valor tiene que conocerse en el formulario; los valores `FIXED_HIDDEN` no se exponen al `Operador`).
- No puede haber ciclos (A depende de B y B de A, directa o indirectamente).
- Si la variable referida está a su vez oculta por sus condiciones, la condición **no se cumple**. Así una cadena «piramidal → tope izquierdo → tramo» se oculta entera.
- Una condición sobre una variable de una dimensión anterior se evalúa con el valor de la subreceta **antecesora** (la de la misma rama), nunca con el de una subreceta hermana.

**Dimensiones** (`dimensions`, nuevo bloque de la receta base):

```json
[
  { "number": 2, "name": "Bobinado", "titleVariable": "sNombreBobinado" },
  { "number": 3, "name": "Capa", "titleVariable": null }
]
```

- Hay una entrada por cada dimensión de 2 en adelante que se use. `name`, de 1 a 40 caracteres, es obligatorio.
- `titleVariable`, opcional, es una variable `EDITABLE` o `FIXED_VISIBLE` de esa dimensión sin `conditionGroups`: su valor completa el título de cada subreceta («Bobinado 2 · Secundario»).
- Las dimensiones son consecutivas: la dimensión N+1 tiene variables si y solo si la N tiene variable de bucle, y una dimensión con bucle encima tiene al menos una variable visible.

**Disposición por dimensión.** `layout` se sustituye por `layouts`, una disposición por dimensión con la misma gramática de la spec 26 (12 columnas, `TITLE`/`VARIABLE`/`TEXT`/`SPACER`, 200 filas como mucho en cada una):

```json
{
  "layouts": [
    { "dimension": 1, "rows": [] },
    { "dimension": 2, "rows": [] }
  ]
}
```

Cada variable visible aparece exactamente una vez, en la disposición de **su** dimensión. Las variables con condición también se colocan: el hueco desaparece cuando están ocultas. Una dimensión sin disposición cuenta como una disposición vacía; una disposición de una dimensión que no se usa debe estar vacía.

**Compatibilidad.** La receta base por defecto y las guardadas antes de esta spec se leen con todas las variables en la dimensión 1, sin bucles ni condiciones, y su `layout` como la disposición de la dimensión 1 (la migración `AddRecipeDimensions` convierte la columna `layout` en `layouts` y añade `dimensions`). Se comportan exactamente como en la spec 26. Las variables nuevas «sin configurar» entran en la dimensión 1, en modo `HIDDEN`.

**Configuración que deja de valer** (amplía la spec 26). Si cambia el tipo o el mapeo de una variable, o desaparece:

- una variable de bucle que ya no vale (desaparece, deja de ser entera o su rango ya no cabe entre 1 y 50) o unas dimensiones que dejan de ser consecutivas **bloquean la activación** (`409 RECIPE_TEMPLATE_INVALID`), igual que un valor fijo inválido;
- un `valueWhenHidden` que ya no vale también la bloquea, porque es un valor que llegaría al PLC;
- si una condición deja de valer (su variable referida desaparece, cambia de tipo o de modo, o su valor ya no es válido), se ignoran **todos** los `conditionGroups` de esa variable, que pasa a verse siempre, y se informa en `staleConfig` con `field: conditionGroups` y `reason: CONDITION_REFERENCE_INVALID`. Ignorar solo esa condición dejaría el grupo más permisivo sin que nadie lo haya decidido.

### Receta

- `values` sigue guardando los valores de la dimensión 1.
- Columna nueva `subrecipes` (JSONB, por defecto `[]`, en la misma migración `AddRecipeDimensions`): el árbol de subrecetas, `[{ "values": [...], "subrecipes": [...] }]`. Las recetas existentes quedan con `[]` y no cambian.
- Una receta tiene como mucho **500 subrecetas** en total, sumando todos los niveles.

**Receta completa** (sustituye a la definición de las specs 25 y 26). Una receta está completa si, en la raíz y en cada subreceta:

1. hay un valor válido para cada variable `EDITABLE` de esa dimensión **que sea visible** según sus condiciones, evaluadas con los valores de la propia subreceta y de sus antecesoras;
2. si la dimensión tiene variable de bucle, hay exactamente tantas subrecetas hijas como su valor (el de la receta o, si es fija, el valor fijo).

Los valores de variables ocultas por condición no se exigen. Si se envían, se ignoran (`ignoredValues`) y desaparecen al volver a guardar, igual que los de variables que ya no son editables.

**Rutas.** Todos los detalles que señalan un valor (`missingVariables`, `staleValues`, `ignoredValues`, errores de validación) llevan `path`: la lista de índices desde la raíz (`[]` es la receta, `[1]` el segundo bobinado, `[1, 0]` la primera capa del segundo bobinado). `missingVariables` pasa a ser una lista de objetos `{ path, signalVariableName }`.

### Lo que llega a la receta activa

Sustituye al apartado de la spec 26. `effectiveValues` deja de ser una lista y pasa a ser un árbol con la misma forma que la receta. En cada nodo van todas las variables de su dimensión que se escribirían en el PLC:

| Situación de la variable                                | Valor                     | `source`      |
| ------------------------------------------------------- | ------------------------- | ------------- |
| `EDITABLE` visible                                      | El de la receta           | `RECIPE`      |
| `FIXED_VISIBLE` visible, `FIXED_HIDDEN`                 | El fijo de la receta base | `FIXED`       |
| `EDITABLE` o `FIXED_VISIBLE` oculta por sus condiciones | `valueWhenHidden`         | `WHEN_HIDDEN` |
| `HIDDEN`                                                | No aparece                |               |

Las subrecetas llevan además `title`: el `name` de su dimensión, su número (desde 1) y, si hay `titleVariable` con valor no vacío, ese valor («Bobinado 2 · Secundario»).

## Backend

### Flujo principal (Given/When/Then)

**Ejemplo de referencia.** Una receta base con estas variables (`iTipoBobinado` es solo un nombre de ejemplo para el tipo de bobinado; el nombre real se decidirá cuando exista en la GVL):

| Variable                       | Dimensión | Modo          | Configuración                                                                          |
| ------------------------------ | --------- | ------------- | -------------------------------------------------------------------------------------- |
| `sNombreReceta`                | 1         | Editable      |                                                                                        |
| `iTipoBobinado`                | 1         | Editable      | Opciones 0 = A, 1 = B, 2 = C                                                           |
| `iNumBobinados`                | 1         | Editable      | Bucle de la dimensión 2, de 1 a 10                                                     |
| `xResetAcumular`               | 1         | Editable      |                                                                                        |
| `rAceleracion`                 | 1         | Fija y oculta | Valor fijo 50                                                                          |
| `sNombreBobinado`              | 2         | Editable      | `titleVariable` de la dimensión 2 («Bobinado»)                                         |
| `rEspiras`                     | 2         | Editable      | Solo si `iTipoBobinado` `EQUALS` 2; oculta, vale 0                                     |
| `rPosicionInicial`             | 2         | Editable      |                                                                                        |
| `rTopeDerecho`                 | 2         | Editable      |                                                                                        |
| `xPiramidal`                   | 2         | Editable      |                                                                                        |
| `rPiramidalTramoTopeIzquierdo` | 2         | Editable      | Solo si `iTipoBobinado` `IN` [1, 2] **y** `xPiramidal` `EQUALS` `true`; oculta, vale 0 |

**Guardar la receta base** (cambio de `PUT …/recipe-template` e `impact`, spec 26)

- **When** un `AdminCliente` o `SuperAdmin` envía, además de lo de la spec 26, `dimension`, `repeatsDimension`, `conditionGroups` y `valueWhenHidden` en cada variable, `dimensions` y `layouts` (en lugar de `layout`).
- **Then** valida todo junto (ver «Casos borde») y guarda como en la spec 26.
- **And** `GET …/recipe-template` devuelve los mismos campos, y en cada variable `conditionCandidates`: las variables que puede referir una condición suya (misma dimensión o anterior, visibles).

**Variables de receta para el formulario** (cambio de `GET …/recipe-variables`, spec 26, los tres roles)

- **Then** cada variable lleva `dimension`, `repeatsDimension` y `conditionGroups`; la respuesta lleva `dimensions` y `layouts` en lugar de `layout`.
- **And** no se expone `valueWhenHidden` (no hace falta para rellenar el formulario), igual que los valores `FIXED_HIDDEN`.

**Crear o editar una receta** (cambio de `POST`/`PUT …/recipes`, spec 25)

- **When** se envía la receta del ejemplo con dos bobinados:
  ```json
  {
    "title": "Bobina 120 mm tipo C",
    "values": [
      { "signalVariableName": "sNombreReceta", "value": "Bobinado" },
      { "signalVariableName": "iTipoBobinado", "value": 2 },
      { "signalVariableName": "iNumBobinados", "value": 2 },
      { "signalVariableName": "xResetAcumular", "value": true }
    ],
    "subrecipes": [
      {
        "values": [
          { "signalVariableName": "sNombreBobinado", "value": "Primario" },
          { "signalVariableName": "rEspiras", "value": 3 },
          { "signalVariableName": "rPosicionInicial", "value": 0 },
          { "signalVariableName": "rTopeDerecho", "value": 10 },
          { "signalVariableName": "xPiramidal", "value": true },
          { "signalVariableName": "rPiramidalTramoTopeIzquierdo", "value": 2.5 }
        ],
        "subrecipes": []
      },
      {
        "values": [
          { "signalVariableName": "sNombreBobinado", "value": "Secundario" },
          { "signalVariableName": "rEspiras", "value": 5 },
          { "signalVariableName": "rPosicionInicial", "value": 1 },
          { "signalVariableName": "rTopeDerecho", "value": 12 },
          { "signalVariableName": "xPiramidal", "value": false }
        ],
        "subrecipes": []
      }
    ]
  }
  ```
- **Then** valida la raíz y cada subreceta con las reglas de su dimensión y guarda `values` y `subrecipes`.
- **And** el segundo bobinado no necesita `rPiramidalTramoTopeIzquierdo`, porque con `xPiramidal: false` está oculto.
- **And** en una Machine sin bucles, `subrecipes` se puede omitir (equivale a `[]`): las recetas de la spec 25 se siguen enviando igual.

**Detalle de una receta** (cambio de `GET …/recipes/:recipeId`, spec 26)

- **Then** devuelve `subrecipes` y, si la receta está completa y la receta base es válida, `effectiveValues` en árbol. Para el ejemplo:
  ```json
  {
    "values": [
      { "signalVariableName": "sNombreReceta", "value": "Bobinado", "source": "RECIPE" },
      { "signalVariableName": "iTipoBobinado", "value": 2, "source": "RECIPE" },
      { "signalVariableName": "iNumBobinados", "value": 2, "source": "RECIPE" },
      { "signalVariableName": "xResetAcumular", "value": true, "source": "RECIPE" },
      { "signalVariableName": "rAceleracion", "value": 50, "source": "FIXED" }
    ],
    "subrecipes": [
      {
        "title": "Bobinado 1 · Primario",
        "values": [
          { "signalVariableName": "sNombreBobinado", "value": "Primario", "source": "RECIPE" },
          { "signalVariableName": "rEspiras", "value": 3, "source": "RECIPE" },
          { "signalVariableName": "rPosicionInicial", "value": 0, "source": "RECIPE" },
          { "signalVariableName": "rTopeDerecho", "value": 10, "source": "RECIPE" },
          { "signalVariableName": "xPiramidal", "value": true, "source": "RECIPE" },
          { "signalVariableName": "rPiramidalTramoTopeIzquierdo", "value": 2.5, "source": "RECIPE" }
        ],
        "subrecipes": []
      },
      {
        "title": "Bobinado 2 · Secundario",
        "values": [
          { "signalVariableName": "sNombreBobinado", "value": "Secundario", "source": "RECIPE" },
          { "signalVariableName": "rEspiras", "value": 5, "source": "RECIPE" },
          { "signalVariableName": "rPosicionInicial", "value": 1, "source": "RECIPE" },
          { "signalVariableName": "rTopeDerecho", "value": 12, "source": "RECIPE" },
          { "signalVariableName": "xPiramidal", "value": false, "source": "RECIPE" },
          {
            "signalVariableName": "rPiramidalTramoTopeIzquierdo",
            "value": 0,
            "source": "WHEN_HIDDEN"
          }
        ],
        "subrecipes": []
      }
    ]
  }
  ```
- **And** `ignoredValues`, `missingVariables` y `staleValues` llevan `path`.

### Casos borde / errores (Given/When/Then)

**Validación de la receta base** (amplía `400 INVALID_RECIPE_TEMPLATE`, spec 26). Por variable, nuevos `reason`:

- `INVALID_DIMENSION`: `dimension` fuera de 1 a 4;
- `DIMENSION_GAP`: hay variables en una dimensión cuya anterior no tiene variable de bucle;
- `EMPTY_DIMENSION`: una variable de bucle cuya dimensión siguiente no tiene ninguna variable visible;
- `DUPLICATED_REPEAT_VARIABLE`: dos variables de bucle en la misma dimensión;
- `INVALID_REPEAT_VARIABLE`: con `repeatReason` (`NOT_AN_INTEGER`, `INVALID_MODE`, `HAS_CONDITIONS`, `RANGE_REQUIRED`, `OUT_OF_REPEAT_RANGE`, `NO_NEXT_DIMENSION` si está en la dimensión 4);
- `INVALID_CONDITION`: con el índice del grupo (`group`), el de la condición (`condition`) y `conditionReason` (`UNKNOWN_VARIABLE`, `LATER_DIMENSION`, `REFERENCE_NOT_VISIBLE`, `SELF_REFERENCE`, `OPERATOR_NOT_APPLICABLE`, `INVALID_VALUE`);
- `INVALID_CONDITION_GROUPS`: con `groupsReason` (`TOO_MANY_GROUPS`, `EMPTY_GROUP`, `TOO_MANY_CONDITIONS`);
- `CONDITION_CYCLE`: con la lista de variables del ciclo;
- `WHEN_HIDDEN_VALUE_REQUIRED`, e `INVALID_WHEN_HIDDEN_VALUE` con `valueReason`;
- `NOT_APPLICABLE` (spec 26) también para `repeatsDimension`, `conditionGroups` o `valueWhenHidden` donde no aplican.

Por dimensión, `{ dimension, reason }`: `DIMENSION_NAME_REQUIRED`, `DIMENSION_NAME_TOO_LONG`, `INVALID_TITLE_VARIABLE`, `UNUSED_DIMENSION` (una entrada de `dimensions`, o una disposición con filas, de una dimensión sin variables; también la dimensión 1 o una fuera de 2 a 4 en `dimensions`), `DUPLICATED_DIMENSION` (dos entradas de `dimensions` o dos disposiciones de la misma dimensión). Los errores de disposición de la spec 26 llevan además `dimension`, y `VARIABLE_NOT_PLACED`/`VARIABLE_REPEATED` se comprueban en la disposición de la dimensión de cada variable (`WRONG_DIMENSION_LAYOUT` si está en otra).

**Validación de una receta** (amplía `400 INVALID_RECIPE_VALUES`, specs 25 y 26). Cada detalle lleva `path`. Nuevos `reason`:

- `SUBRECIPE_COUNT_MISMATCH`: el número de subrecetas hijas no coincide con el valor de la variable de bucle (con `expected` y `actual`);
- `UNEXPECTED_SUBRECIPES`: subrecetas en una dimensión sin bucle;
- `TOO_MANY_SUBRECIPES`: más de 500 en total.

- `WRONG_DIMENSION`: un valor de una variable editable de otra dimensión (p. ej. `rEspiras` en la raíz cuando es de la dimensión 2).

Un valor de una variable oculta por sus condiciones **no es un error**: al crear o editar se descarta y no se guarda. En una receta ya guardada, `ignoredValues` lleva el motivo de cada valor: `HIDDEN_BY_CONDITION` (la condición ha cambiado después) o `NOT_EDITABLE` (la variable ya no es editable en esa dimensión, ha cambiado de dimensión o ha dejado de ser de receta). Las subrecetas que sobran porque se ha quitado un bucle se tratan igual: sus valores salen en `ignoredValues` y desaparecen al guardar, sin dejar la receta incompleta.

**Recetas que pasan a incompletas** por un cambio en la receta base (amplía la spec 26). Además de los casos de la spec 26, una receta puede quedar incompleta si:

- una variable cambia de dimensión: el valor que tenía en la dimensión anterior pasa a `ignoredValues` y falta en la nueva (`missingVariables` en cada subreceta);
- se añade un bucle: la receta no tiene subrecetas (`SUBRECIPE_COUNT_MISMATCH` en `staleValues` de la raíz);
- se cambia una condición y una variable que estaba oculta pasa a verse sin valor.

Todo esto cuenta en `POST …/recipe-template/impact` como cualquier otro cambio, sin reglas nuevas. Al revés, una variable que pasa a ocultarse por una condición nunca deja una receta incompleta.

**Valor del bucle que cambia de rango.** Si se baja el `max` de la variable de bucle y una receta tiene más subrecetas, su valor sale en `staleValues` (`OUT_OF_RANGE`) y la receta queda incompleta. Sus subrecetas se conservan hasta que alguien la edite.

**Acceso.** Sin cambios respecto a las specs 25 y 26.

### Contrato de entrada/salida

Ver [11-api-rest.md](../11-api-rest.md), sección "Recipe" (se amplía). No hay rutas nuevas; cambian los cuerpos y respuestas de:

| Método    | Ruta                                                 | Cambio                                                                                       |
| --------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| GET, PUT  | `/api/v1/machines/:machineId/recipe-template`        | Campos nuevos por variable; `dimensions`; `layouts` en lugar de `layout`                     |
| POST      | `/api/v1/machines/:machineId/recipe-template/impact` | Mismo cuerpo que el `PUT`                                                                    |
| GET       | `/api/v1/machines/:machineId/recipe-variables`       | `dimension`, `repeatsDimension`, `conditionGroups`; `dimensions`; `layouts`                  |
| POST, PUT | `/api/v1/machines/:machineId/recipes[/:recipeId]`    | `subrecipes`                                                                                 |
| GET       | `/api/v1/machines/:machineId/recipes/:recipeId`      | `subrecipes`; `effectiveValues` en árbol; `path` en los detalles; `missingVariables` objetos |

Los DTOs de `subrecipes` son anidados, con 4 niveles como mucho y 50 elementos por lista.

### Criterios de aceptación backend

1. `PUT /recipe-template` acepta `dimension`, `repeatsDimension`, `conditionGroups`, `valueWhenHidden`, `dimensions` y `layouts`, y rechaza con `400 INVALID_RECIPE_TEMPLATE`, con todos los problemas, dimensiones no consecutivas o vacías, más de una variable de bucle por dimensión, bucles no enteros, con condiciones o con rango fuera de 1 a 50, condiciones sobre variables de dimensiones posteriores, no visibles o en ciclo, operadores que no aplican al tipo, grupos vacíos o de más (5 grupos, 10 condiciones por grupo), `valueWhenHidden` ausente o inválido y variables colocadas en la disposición de otra dimensión.
2. Las recetas base guardadas antes de esta spec y la receta base por defecto se leen con todo en la dimensión 1 y se comportan como en la spec 26.
3. Crear o editar una receta valida la raíz y cada subreceta con las reglas de su dimensión: exige los valores de las variables editables visibles según sus condiciones (evaluadas con la propia subreceta y sus antecesoras), exige tantas subrecetas como el valor del bucle y descarta los valores de variables ocultas. Los errores llevan `path`.
4. Una variable con `conditionGroups` se ve si se cumplen todas las condiciones de al menos uno de sus grupos. Una condición sobre una variable oculta por sus propias condiciones no se cumple.
5. El detalle de una receta completa devuelve `effectiveValues` en árbol, con `RECIPE`, `FIXED` y `WHEN_HIDDEN`, sin las `HIDDEN`, y con el `title` de cada subreceta.
6. Mover una variable de dimensión, añadir un bucle o cambiar una condición deja incompletas las recetas afectadas (`missingVariables`, `staleValues` e `ignoredValues` con `path`) y se cuenta en `impact`.
7. Una variable de bucle o un `valueWhenHidden` que dejan de valer bloquean la activación (`409 RECIPE_TEMPLATE_INVALID`); una condición cuya variable referida deja de valer se ignora y se informa en `staleConfig`.
8. Una receta con más de 500 subrecetas se rechaza.
9. `recipe-variables` no expone `valueWhenHidden` ni valores `FIXED_HIDDEN`.
10. Nada de esta spec lee ni escribe en el PLC ni genera puntos en InfluxDB.
11. Cobertura ≥ 80 % en Entities y Use Cases. La evaluación de condiciones, la detección de ciclos, la validación de dimensiones, la completitud por subreceta y `effectiveValues` son funciones puras con tests unitarios.

### Pruebas

- **Unitarias**: cada operador por tipo; varias condiciones sobre variables distintas (un desplegable con `IN` y un `Boolean`) en la misma variable, cumpliéndose todas, una o ninguna; varios grupos (O) con uno, varios o ningún grupo cumplido; una variable que condiciona a varias; condiciones encadenadas y ocultas en cascada; ciclos directos e indirectos; referencias a dimensión posterior y a variables no visibles; dimensiones con huecos y vacías; variable de bucle válida e inválida; completitud con rutas en dos y tres niveles; condición que mira a la subreceta antecesora y no a la hermana; `effectiveValues` del ejemplo de referencia; lectura de recetas base antiguas; impacto de mover una variable de dimensión.
- **Integración** (amplía el flujo de la spec 26 en `recipe-template.integration-spec.ts`, contra PostgreSQL real): receta base con dimensión 2, bucle y una condición → receta con 3 bobinados → `effectiveValues` en árbol con un `WHEN_HIDDEN` → bajar el `max` del bucle a 2 (impacto: 1 receta) → la receta queda incompleta y no se puede activar. Una receta insertada sin `subrecipes`, como las de la spec 25, se lee con `[]` y sigue completa (la migración `AddRecipeDimensions` la aplica CI con `migration:run` antes de la suite).
- **E2E** (Playwright, amplía `recipe-template.spec.ts`): un `AdminCliente` pone `iNumBobinados` como bucle de la dimensión 2, selecciona a la vez `rEspiras`, `xPiramidal` y otras variables de bobinado y las pasa en bloque a la dimensión 2, y condiciona un tramo de piramidal a dos variables a la vez: un desplegable de la dimensión 1 (`IN`) y `xPiramidal`. Un `Operador` crea una receta con 2 bobinados, activa el piramidal solo en el primero y ve aparecer el tramo solo en ese; al cambiar el desplegable a una opción no incluida, el tramo desaparece en los dos.

## Frontend

### Flujo principal (Given/When/Then, interacción de usuario)

**Pestaña «Variables»** (pantalla `/config/machines/:machineId/recipe-template`, spec 26)

- **Then** cada fila muestra, además, un selector «Dimensión» (1 a 4) y la lista tiene un filtro por dimensión. El resumen de la cabecera cuenta las variables por dimensión.
- **When** despliega una fila de una variable entera editable o fija visible.
- **Then** ve la casilla «Repite la dimensión N+1» (con el mínimo y el máximo obligatorios). Marcarla en una variable desmarca la que hubiera en esa dimensión, con un aviso.
- **When** despliega cualquier fila editable o fija visible.
- **Then** ve «Mostrar solo si…»: uno o varios grupos de condiciones. Dentro de un grupo, «Añadir condición» (se unen con «y»); entre grupos, «Añadir alternativa» (se unen con «o»). Debajo, un resumen en lenguaje natural: «Se ve si Tipo de bobinado es B o C y Piramidal está activado, o si Ortocíclico está activado». Cada condición tiene un desplegable con las variables permitidas (de su dimensión o anteriores, visibles), el operador (solo los que aplican a su tipo, con textos «es igual a», «es distinto de», «es uno de», «no es ninguno de», «mayor que», «mayor o igual que», «menor que», «menor o igual que») y el valor con el control del tipo de la variable referida (interruptor con sus textos, desplegable de opciones, número o texto). Con alguna condición aparece «Valor cuando está oculta», obligatorio, que empieza con el valor por defecto si lo hay.
- **And** si una condición crearía un ciclo, se marca al momento con «Esta condición crea un ciclo: A → B → A».

**Selección múltiple en «Variables»**

- **Given** la pestaña «Variables», con o sin buscador y filtros.
- **Then** cada fila tiene una casilla de selección. En la cabecera, una casilla «Seleccionar las N que se muestran» (respeta el buscador y los filtros, y queda a medias si solo hay algunas seleccionadas). Mayúsculas + clic selecciona el rango entre la última casilla pulsada y esta. La selección se mantiene al cambiar de filtro, para poder sumar variables de varias búsquedas.
- **When** hay al menos una variable seleccionada.
- **Then** aparece una barra fija con «N seleccionadas», «Quitar selección» y estas acciones, que se aplican a todas a la vez:
  - **Dimensión**: pasa todas a la dimensión elegida (y las mueve de cuadrícula en «Disposición»);
  - **Modo**: «Editable», «Fija y visible», «Fija y oculta» u «Oculta». Las que pasan a fijas sin valor fijo toman su valor por defecto si lo tienen; si no, quedan marcadas con «Falta el valor fijo»;
  - **Condiciones**, con el mismo editor de grupos que una fila:
    - «Añadir condición a todas»: se añade a cada grupo de cada variable (crea un grupo si no tenía);
    - «Añadir alternativa a todas»: añade un grupo nuevo a cada una;
    - «Sustituir condiciones»: deja a todas exactamente los grupos que se definen;
    - «Quitar condiciones»;
  - **Valor cuando está oculta**: «Usar el valor por defecto de cada una» o, si todas las seleccionadas son del mismo tipo, un valor común.
- **And** una acción solo se aplica donde es válida. Si alguna variable no la admite (la condición mira a una dimensión posterior o a sí misma, crearía un ciclo, es la variable de bucle, el tipo no admite el operador…), se salta y un resumen lo explica: «Aplicado a 12 de 14. No se ha aplicado a: `rEspiras` (la condición mira a una dimensión posterior), `iNumBobinados` (es la variable de bucle)». Nunca se omite nada sin avisar.
- **And** el editor de condiciones de la barra solo ofrece las variables que valen para al menos una de las seleccionadas, e indica cuántas no la admiten.
- **And** tras cada acción, un toast con «Deshacer» devuelve las variables afectadas al estado anterior. Como en el resto de la pantalla, nada se guarda hasta pulsar «Guardar».
- **And** para dar las mismas condiciones a toda una dimensión basta con filtrar por esa dimensión, seleccionar las que se muestran y usar «Añadir condición a todas».

**Pestaña «Disposición»**

- **Then** un selector de dimensión arriba («Receta», «Dimensión 2 · Bobinado»…) cambia la cuadrícula que se edita. En las dimensiones 2 en adelante hay un campo «Nombre de la subreceta» y un desplegable «Variable para el título».
- **And** pasar una variable a otra dimensión en «Variables» la quita de la cuadrícula anterior y la coloca al final de la nueva.

**Pestaña «Vista previa»**

- **Then** el formulario real con dos subrecetas de ejemplo en cada dimensión repetida, con los valores por defecto. Cambiar valores en la vista previa hace aparecer y desaparecer las variables con condiciones.

**Formulario de recetas** (`recipe-form-page`)

- **Then** se pinta la disposición de la dimensión 1. Debajo, para cada dimensión repetida, un bloque con el nombre de la dimensión y un paginador («Bobinado 1 de 4»), con «Anterior», «Siguiente» y un botón por subreceta cuando hay 10 o menos (si hay más, un desplegable). Cada página pinta la disposición de su dimensión con los valores de esa subreceta y, dentro, el bloque de la dimensión siguiente si la hay.
- **When** cambia el valor de la variable de bucle.
- **Then** al subir se crean las subrecetas que faltan con los valores por defecto; al bajar, un diálogo pide confirmación («Se descartarán Bobinado 3 y Bobinado 4, con lo que contienen.»). El diálogo se abre al salir del campo (o al pulsar «Guardar»), no en cada pulsación: escribir «10» sobre 2 no debe pedir descartar al teclear el «1». Si cancela, el valor vuelve al número de subrecetas que hay.
- **And** cada página tiene «Copiar de la anterior», que copia los valores (y las subrecetas que contiene) de la subreceta anterior, con confirmación si la página ya tenía valores.
- **When** cambia un valor del que dependen condiciones.
- **Then** las variables afectadas aparecen o desaparecen en ese momento, en la subreceta actual y en sus descendientes. Lo escrito en una variable que se oculta se conserva mientras no se guarde, por si vuelve a verse.
- **And** el contador «X de Y variables con valor» cuenta todas las editables visibles de toda la receta, y cada página del paginador muestra su propio estado (completa, con errores, sin rellenar).
- **And** el título de cada página usa la variable de título en cuanto tiene valor («Bobinado 2 · Secundario»).
- **And** con el filtro activo, se sustituye la disposición por la lista de variables que coinciden, cada una con la subreceta a la que pertenece («Bobinado 2 › Espiras»).

**Detalle de la receta activa.** «Lo que llegaría a la máquina» (spec 26) muestra el árbol: dimensión 1 y un apartado plegable por subreceta, con el origen de cada valor («Receta», «Valor fijo», «Valor cuando está oculta»).

### Casos borde / errores de UI

- **Errores del Backend con `path`**: el paginador marca las subrecetas con errores, se abre la página del primer error y el foco va a su campo.
- **Receta que pasa a incompleta** por la receta base (spec 25): el aviso agrupa los problemas por subreceta, con enlace a cada página.
- **Errores de la receta base** (`INVALID_RECIPE_TEMPLATE`): los errores de condiciones se marcan en la condición concreta; los de dimensión, en el selector de dimensión de «Disposición» con su número de errores.
- **Muchas subrecetas**: por encima de 10 en un nivel, el paginador usa un desplegable; la pantalla nunca pinta más de una subreceta por nivel a la vez.
- **Pantallas estrechas**: el paginador se reduce a «Anterior», «N de M» y «Siguiente» por debajo de `md`.

### Componentes/pantallas involucrados

Referencia: [08-frontend-dashboard.md](../08-frontend-dashboard.md) §8.6 y [12-convenciones-frontend.md](../12-convenciones-frontend.md).

- `config/components/recipe-template-variable-row` (spec 26): dimensión, bucle, condiciones y valor cuando está oculta.
- `config/components/recipe-condition-editor` (componente nuevo): los grupos de condiciones de una variable o de una selección, con su validación y el resumen en lenguaje natural. Los grupos son un `fieldset` con `legend` («Alternativa 1»), y el resumen está en una región `aria-live="polite"`.
- `config/components/recipe-template-bulk-bar` (componente nuevo): la barra de acciones de la selección múltiple. Anuncia el número de seleccionadas y el resultado de cada acción en una región `aria-live`, y se maneja entera con teclado.
- Funciones puras nuevas en `recipes/use-cases/`:
  - `recipe-template-rules.ts` (spec 26): dimensiones, bucles, condiciones y disposición por dimensión en la validación, la petición y el reparto de errores del Backend;
  - `recipe-template-bulk.ts`: cada acción masiva sobre una lista de configuraciones, que devuelve las aplicadas, las saltadas con su motivo y el estado anterior (para «Deshacer»). Va aparte para no pasar de las mil líneas en `recipe-template-rules.ts`;
  - `recipe-conditions.ts`: operadores por tipo, evaluación de condiciones, detección de ciclos y el resumen en lenguaje natural (espejo de `backend/src/entities/recipe-conditions.vo.ts`);
  - `recipe-tree.ts`: el árbol de subrecetas del formulario (evaluación de cada nodo con sus antecesores, creación y recorte de subrecetas, copia de la anterior, rutas de los errores, búsqueda y el árbol de ejemplo de la vista previa).
- `config/components/recipe-layout-editor` (spec 26): recibe la dimensión que edita; `config/pages/recipe-template-page` añade el selector de dimensión y los datos de cada dimensión.
- `recipes/components/recipe-layout` (spec 26): se reutiliza sin cambios para cada dimensión, y oculta las variables cuyas condiciones no se cumplen.
- `recipes/components/recipe-tree-form` (componente nuevo): la dimensión 1 y, debajo, cada dimensión repetida con su paginador, anidadas. Lo usan el formulario de recetas y la vista previa de la receta base.
- `recipes/components/recipe-subrecipe-pager` (componente nuevo): el paginador de un nivel. Es un `nav` con `aria-label` («Bobinados»), `aria-current="page"` en la página abierta y el estado de cada página en su nombre accesible («Bobinado 3, con errores»). Al cambiar de página, el foco va al título de la subreceta.
- `recipes/pages/recipe-form-page` (spec 25): el estado del formulario pasa a ser un árbol.
- Se reutilizan el diálogo de confirmación, el toast (que gana un botón de acción opcional para «Deshacer») y las clases de formulario. Iconos: los mismos de la spec 26 (`arrow-left.svg` girado para «Anterior»/«Siguiente»).

### Criterios de aceptación frontend

1. En «Variables» se asigna la dimensión de cada variable, se marca la variable de bucle (solo enteros, una por dimensión) y se editan grupos de condiciones (Y dentro del grupo, O entre grupos; sobre desplegables, `Boolean`, números o textos) con solo las variables y operadores permitidos y un resumen en lenguaje natural; los ciclos se señalan al momento; con condiciones, «Valor cuando está oculta» es obligatorio.
2. Se pueden seleccionar varias variables (una a una, por rango con Mayúsculas o todas las que muestra el filtro) y cambiarles a la vez la dimensión, el modo, las condiciones (añadir, añadir alternativa, sustituir, quitar) y el valor cuando están ocultas. Las variables que no admiten la acción se saltan con un resumen del motivo, y cada acción se puede deshacer.
3. En «Disposición» se elige la dimensión, se edita su cuadrícula, su nombre y su variable de título; cambiar una variable de dimensión, una a una o en bloque, la mueve de cuadrícula.
4. La vista previa muestra subrecetas de ejemplo y aplica las condiciones en vivo.
5. El formulario de recetas muestra cada dimensión repetida con un paginador accesible, crea subrecetas al subir el bucle y pide confirmación al bajarlo, y permite copiar la subreceta anterior.
6. Las variables con condiciones aparecen y desaparecen al cambiar los valores de los que dependen, mirando la subreceta actual y sus antecesoras; las ocultas no cuentan como pendientes.
7. Los errores (del cliente o del Backend con `path`) se señalan en el paginador y llevan a la subreceta y al campo con error.
8. «Lo que llegaría a la máquina» muestra el árbol de valores con su origen.
9. Una Machine sin dimensiones ni condiciones se ve y se usa exactamente como en la spec 26.

## Seguridad (OWASP Top 10, [06-seguridad-global.md](../06-seguridad-global.md))

- **A01 Control de acceso**: sin cambios en las rutas. `valueWhenHidden` y los valores `FIXED_HIDDEN` no salen en `recipe-variables`; por eso las condiciones solo pueden referirse a variables visibles.
- **A03 Inyección**: las condiciones son datos (variable, operador de una lista cerrada y valor), evaluados por una función pura. Nunca se construyen ni se interpretan expresiones (`eval`, `new Function`). Los nombres de dimensión se pintan como texto.
- **A04 Diseño inseguro**:
  - límites: 4 dimensiones, 50 subrecetas por nivel, 500 en total, 5 grupos por variable, 10 condiciones por grupo y 50 valores por condición `IN`. Acotan el JSONB y el trabajo de validación;
  - los DTOs anidados limitan la profundidad a 4 niveles, para que un cuerpo muy profundo no agote la pila del validador;
  - `valueWhenHidden` se valida igual que un valor fijo, así que no permite saltarse los límites del mapeo (spec 20).
- **Mass assignment**: DTOs anidados con `whitelist`/`forbidNonWhitelisted`, también en `subrecipes` y `conditionGroups`.

## Fuera de alcance

- Cargar la receta activa en la máquina (orden de escritura de las subrecetas y aviso al PLC entre una y otra).
- Grupos dentro de grupos (más de dos niveles de Y/O); condiciones entre subrecetas hermanas.
- Selección múltiple y acciones en bloque en la pestaña «Disposición» (allí se sigue moviendo elemento a elemento).
- Más de una variable de bucle por dimensión, o bucles cuyo número no salga de una variable.
- Reordenar, insertar o borrar una subreceta concreta: el número solo cambia con la variable de bucle, por el final.
- Valores por defecto distintos por subreceta.
