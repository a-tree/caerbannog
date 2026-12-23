/** schema/ の全てのスキーマから、型と検証関数を src/generated/ に生成する（task gen） */
import { glob, mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { Ajv2020, type AnySchemaObject } from 'ajv/dist/2020.js'
import * as standalone from 'ajv/dist/standalone/index.js'
import { compile, type JSONSchema } from 'json-schema-to-typescript'

const OUT = 'src/generated'

/** 静的サイトで eval を使わずに済むよう、検証関数も前もって生成する */
function validatorCode(schema: JSONSchema): string {
  const ajv = new Ajv2020({ code: { source: true, esm: true }, allowUnionTypes: true })
  const code = standalone.default(ajv, ajv.compile(schema as AnySchemaObject))
  // Ajv は esm: true でも補助関数を require で読む。ブラウザに require はないので import に直す
  const imports: string[] = []
  const converted = code.replace(/require\("([^"]+)"\)\.default/g, (_match: string, path: string) => {
    const name = `runtime${imports.length}`
    imports.push(`import ${name} from '${path}.js'`)
    return `(${name}.default ?? ${name})`
  })
  if (converted.includes('require(')) throw new Error('検証関数に require が残っています')
  return [...imports, converted].join('\n')
}

await mkdir(OUT, { recursive: true })
const names = new Set<string>()
for await (const file of glob('schema/**/*.json')) {
  const name = basename(file, '.schema.json')
  if (!file.endsWith('.schema.json') || names.has(name)) {
    throw new Error(`${file}: 名前は「重複しない名前.schema.json」にしてください`)
  }
  names.add(name)

  const schema = JSON.parse(await readFile(file, 'utf8')) as JSONSchema
  const { title } = schema
  if (!title) throw new Error(`${file}: title（型の名前）がありません`)
  const banner = `/* ${file} から task gen で生成したもの。手で編集しない */`
  const types = await compile(schema, title, {
    additionalProperties: false,
    bannerComment: banner,
    // 配列の長さを型（組の列挙）にすると、巨大な型になる
    ignoreMinAndMaxItems: true,
  })
  await writeFile(`${OUT}/${name}.ts`, types)
  await writeFile(`${OUT}/validate-${name}.js`, `${banner}\n${validatorCode(schema)}`)
  await writeFile(
    `${OUT}/validate-${name}.d.ts`,
    `${banner}
import type { ErrorObject } from 'ajv'
import type { ${title} } from './${name}.ts'
declare const validate: { (data: unknown): data is ${title}; errors?: ErrorObject[] | null }
export default validate
`,
  )
}
if (names.size === 0) throw new Error('schema/ にスキーマがありません')
console.log(`生成 ${OUT}/: ${[...names].sort().join(', ')}`)
