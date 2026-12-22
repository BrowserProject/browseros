// The licence texts of the packages a build contains, as one text. `modules` are the files that went into it.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
export function licenses(modules: Iterable<string>) {
  const folders = new Set<string>()
  for (const id of modules) {
    const found = id.replaceAll('\\', '/').match(/^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/?]+)\//)
    if (found && existsSync(found[1] + '/package.json')) folders.add(found[1])
  }
  const texts = new Map<string, string>()
  for (const folder of folders) {
    const { name, version, license } = JSON.parse(readFileSync(folder + '/package.json', 'utf8')),
      files = readdirSync(folder)
        .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f))
        .sort()
    if (!files.length && !license) throw Error('Keine Lizenz gefunden: ' + name)
    const text = files.map((f) => readFileSync(folder + '/' + f, 'utf8').trim()).join('\n\n')
    texts.set(name + ' ' + version, 'Lizenz: ' + (license || 'siehe unten') + (text && '\n\n' + text))
  }
  return (
    'BrowserOS enthält diese Pakete und Schriften anderer.\n' +
    [...texts]
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([name, text]) => '\n' + '='.repeat(80) + '\n' + name + '\n' + text + '\n')
      .join('')
  )
}
