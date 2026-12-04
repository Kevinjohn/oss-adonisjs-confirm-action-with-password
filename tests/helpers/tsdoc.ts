import { readFile } from 'node:fs/promises'
import ts from 'typescript'

/** The TSDoc of one declaration: its description and each tag with its text. */
export interface TsDoc {
  description: string
  tags: { name: string; text: string }[]
}

function declarationName(statement: ts.Statement): string | undefined {
  if (ts.isExportAssignment(statement)) return 'default'
  if (ts.isVariableStatement(statement)) {
    const [declaration] = statement.declarationList.declarations
    return ts.isIdentifier(declaration.name) ? declaration.name.text : undefined
  }
  if (
    ts.isClassDeclaration(statement) ||
    ts.isFunctionDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement)
  ) {
    return statement.name?.text
  }
}

function tagText(tag: ts.JSDocTag): string {
  const comment = ts.getTextOfJSDocComment(tag.comment) ?? ''
  if (ts.isJSDocThrowsTag(tag) && tag.typeExpression) {
    return `{${tag.typeExpression.type.getText()}} ${comment}`
  }
  return comment
}

/**
 * Reads the TSDoc of a top-level declaration in a repository file (`default` for the default
 * export), or of one member of a class or interface, with the TypeScript parser.
 */
export async function readTsDoc(file: string, name: string, member?: string): Promise<TsDoc> {
  const text = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const declaration = source.statements.find((statement) => declarationName(statement) === name)
  if (!declaration) throw new TypeError(`${file} declares no ${name}`)
  let node: ts.Node = declaration
  if (member !== undefined) {
    const members: readonly ts.Node[] =
      ts.isClassDeclaration(declaration) || ts.isInterfaceDeclaration(declaration)
        ? declaration.members
        : []
    const found = members.find((candidate) => {
      const memberName = ts.getNameOfDeclaration(candidate as ts.Declaration)
      return memberName !== undefined && ts.isIdentifier(memberName) && memberName.text === member
    })
    if (!found) throw new TypeError(`${name} in ${file} has no member ${member}`)
    node = found
  }
  const docs = ts.getJSDocCommentsAndTags(node).filter((doc) => ts.isJSDoc(doc))
  return {
    description: docs.map((doc) => ts.getTextOfJSDocComment(doc.comment) ?? '').join('\n'),
    tags: docs.flatMap((doc) =>
      (doc.tags ?? []).map((tag) => ({ name: tag.tagName.text, text: tagText(tag) }))
    ),
  }
}
