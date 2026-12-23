/** schema/ から型と検証関数を src/generated/ に生成する（task gen） */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { Ajv2020, type AnySchemaObject } from 'ajv/dist/2020.js'
import * as standalone from 'ajv/dist/standalone/index.js'
import { compile, type JSONSchema } from 'json-schema-to-typescript'

const SCHEMA = 'schema/save-data.schema.json'
const OUT = 'src/generated'
const BANNER = `/* ${SCHEMA} から task gen で生成したもの。手で編集しない */`

const schema = JSON.parse(await readFile(SCHEMA, 'utf8')) as JSONSchema

const types = await compile(schema, 'SaveData', {
  additionalProperties: false,
  bannerComment: BANNER,
  // 配列の長さを型（組の列挙）にすると、最大 200 行の階などで巨大な型になる
  ignoreMinAndMaxItems: true,
})

// 静的サイトで eval を使わずに済むよう、検証関数も前もって生成する
const ajv = new Ajv2020({ code: { source: true, esm: true } })
const compiled = ajv.compile(schema as AnySchemaObject)
const code = standalone.default(ajv, compiled)

// Ajv は esm: true でも補助関数を require で読む。ブラウザに require はないので import に直す
const imports: string[] = []
const validator = code.replace(/require\("([^"]+)"\)\.default/g, (_, path: string) => {
  const name = `runtime${imports.length}`
  imports.push(`import ${name} from '${path}.js'`)
  return `(${name}.default ?? ${name})`
})
if (validator.includes('require(')) throw new Error('検証関数に require が残っています')

await mkdir(OUT, { recursive: true })
await writeFile(`${OUT}/save-data.ts`, types)
await writeFile(`${OUT}/validate-save-data.js`, [BANNER, ...imports, validator].join('\n'))
await writeFile(
  `${OUT}/validate-save-data.d.ts`,
  `${BANNER}
import type { ErrorObject } from 'ajv'
import type { SaveData } from './save-data.ts'
declare const validate: { (data: unknown): data is SaveData; errors?: ErrorObject[] | null }
export default validate
`,
)
console.log(`生成 ${OUT}/`)
