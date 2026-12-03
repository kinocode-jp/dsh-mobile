// プラグインが自分で描く文字（ja・en・zh・ru）と、DSH の画面の部品を名前で探す箇所の検査。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { pickPageLanguage, unauthorizedHtml } from '../lib/gateway.mjs'

const source = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const LANGS = ['ja', 'en', 'zh', 'ru']

const block = source.match(/\n    const UI_TEXT = \{[\s\S]*?\n    \};\n/)
assert.ok(block, 'UI_TEXT must be testable from the shipped client')
const langBlock = source.match(/\n    const DATE_LOCALES = [\s\S]*?\n    function watchLang/)
assert.ok(langBlock, 'the language helpers must be testable from the shipped client')

/** UI_TEXT plus the helpers, run against a fake page language and browser languages. */
function helpers(htmlLang, browserLangs = []) {
  const documentElement = { getAttribute: name => (name === 'lang' ? htmlLang : null) }
  return runInNewContext(block[0] + langBlock[0].replace(/\n    function watchLang$/, '') + '; ({ UI_TEXT, pickLang, uiLang, t })', {
    document: { documentElement },
    navigator: { languages: browserLangs, language: browserLangs[0] },
  })
}
const { UI_TEXT } = helpers('en')
const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()

test('every shipped language has the same keys, all filled, with the same placeholders', () => {
  assert.deepEqual(Object.keys(UI_TEXT).sort(), [...LANGS].sort())
  const keys = Object.keys(UI_TEXT.en).sort()
  for (const lang of LANGS) {
    assert.deepEqual(Object.keys(UI_TEXT[lang]).sort(), keys, `${lang} has the same keys as en`)
    for (const key of keys) {
      const text = UI_TEXT[lang][key]
      assert.equal(typeof text, 'string')
      assert.ok(text.trim().length > 0, `${lang}.${key} is filled`)
      assert.deepEqual(placeholders(text), placeholders(UI_TEXT.en[key]), `${lang}.${key} keeps the placeholders`)
    }
  }
})

test('Russian copy is Russian, not copied from another language', () => {
  for (const [key, text] of Object.entries(UI_TEXT.ru)) {
    assert.ok(!/[ぁ-んァ-ヶ一-龠]/.test(text), `ru.${key} has no Japanese or Chinese characters`)
    assert.notEqual(text, UI_TEXT.en[key], `ru.${key} is translated`)
    assert.match(text, /[А-Яа-яЁё]/, `ru.${key} is written in Cyrillic`)
  }
})

test('every key the client asks for is in the dictionary', () => {
  const asked = new Set()
  for (const m of source.matchAll(/\bt\("(\w+)"/g)) asked.add(m[1])
  for (const m of source.matchAll(/floatingButton\("\w+", "(\w+)"/g)) asked.add(m[1])
  for (const name of ['ERRORS', 'DIR_ERRORS', 'STATUS_LABEL']) {
    const table = source.match(new RegExp(`\\n    const ${name} = (\\{[\\s\\S]*?\\n    \\});`))
    assert.ok(table, `${name} is in the client`)
    for (const key of Object.values(runInNewContext(`(${table[1]})`))) asked.add(key)
  }
  // t(cond ? "a" : "b") forms.
  for (const m of source.matchAll(/t\(([^()]*\?[^()]*)\)/g)) for (const k of m[1].matchAll(/"(\w+)"/g)) asked.add(k[1])
  assert.ok(asked.size > 40)
  for (const key of asked) assert.ok(Object.hasOwn(UI_TEXT.en, key), `"${key}" is in UI_TEXT`)
})

test('no Japanese copy is left outside the dictionary and DSH name matching', () => {
  const withoutDictionary = source.replace(block[0], '\n')
  // Names of DSH's own controls, matched in every language DSH ships.
  const matchers = /^\s*(const (PHONE_HIDDEN_LABELS|SIDEBAR_TOGGLE_LABEL|NEW_SESSION_LABEL|WORKSPACE_NEW_SESSION_LABEL|ACCOUNT_MENU_LABEL|HEADER_\w+|EXTERNAL_LABELS) =|"[^"]*"(, "[^"]*")*,$|"HTTP\(S\)アドレスを入力")/
  const left = withoutDictionary.split('\n').map((line, i) => [i + 1, line])
    .filter(([, line]) => /[ぁ-んァ-ヶ]/.test(line.replace(/\/\/.*$/, '')))
    .filter(([, line]) => !/^\s*\/\//.test(line) && !matchers.test(line))
  assert.deepEqual(left, [])
})

test('the language follows DSH (<html lang>), then the browser, then English', () => {
  assert.equal(helpers('ru').uiLang(), 'ru')
  assert.equal(helpers('ru-RU').uiLang(), 'ru')
  assert.equal(helpers('zh-CN').uiLang(), 'zh')
  assert.equal(helpers('ja').uiLang(), 'ja')
  assert.equal(helpers('en').uiLang(), 'en')
  // A DSH language the plugin does not ship falls back to English, like DSH.
  assert.equal(helpers('de', ['ru-RU']).uiLang(), 'en')
  // No <html lang> yet: the browser's first shipped language.
  assert.equal(helpers(null, ['de-DE', 'ru-RU', 'en']).uiLang(), 'ru')
  assert.equal(helpers('', ['fr']).uiLang(), 'en')
})

test('t() fills placeholders and translates into the current language', () => {
  assert.equal(helpers('ru').t('connectPhone'), 'Подключить телефон')
  assert.equal(helpers('ru').t('expiresIn', { min: 4, sec: 7, origins: 'https://a' }), 'Действует ещё 4 мин 7 с (адреса: https://a)')
  assert.equal(helpers('ja').t('confirmRemove', { name: 'Pixel' }), 'Pixel の接続を削除しますか？')
  assert.equal(helpers('zh').t('saveToPhone'), '保存到手机')
})

/** A matcher constant from the shipped client. */
function constant(name) {
  const m = source.match(new RegExp(`\\n    const ${name} = ([^\\n]*?|\\[[\\s\\S]*?\\n    \\]|\\{[\\s\\S]*?\\n    \\});\\n`))
  assert.ok(m, `${name} is in the client`)
  return runInNewContext(`(${m[1]})`)
}

// Names from DSH's own dictionaries (dsh-client-ui-* src/client/locales.ts, 0.2.2-rc.5 and 0.2.3-alpha.3).
test('DSH controls are found when DSH is in Russian', () => {
  assert.ok(constant('SIDEBAR_TOGGLE_LABEL').test('Открыть боковую панель'))
  assert.ok(constant('SIDEBAR_TOGGLE_LABEL').test('Свернуть боковую панель'))
  assert.ok(constant('NEW_SESSION_LABEL').test('Новая сессия'))
  assert.ok(constant('WORKSPACE_NEW_SESSION_LABEL').test('Новая сессия в dsh-mobile'))
  assert.ok(!constant('WORKSPACE_NEW_SESSION_LABEL').test('Новая сессия'))
  assert.ok(constant('ACCOUNT_MENU_LABEL').test('Меню аккаунта'))
  assert.ok(constant('HEADER_SUBAGENTS').test('Выполняется субагентов: 2'))
  assert.ok(constant('HEADER_JOBS').test('Выполняется фоновых заданий: 3'))
  assert.ok(constant('HEADER_LIVE').test('Выполняется фоновых заданий: 3'))
  assert.ok(constant('PHONE_HIDDEN_LABELS').includes('Открыть в Finder'))
  assert.ok(constant('PHONE_HIDDEN_LABELS').includes('Больше способов открыть'))
  assert.ok(constant('PHONE_HIDDEN_LABELS').includes('Сплит'))
  assert.ok(constant('EXTERNAL_LABELS').includes('Открыть в системном браузере'))
  assert.ok(Object.hasOwn(constant('BROWSER_ADDRESS_LABELS'), 'Введите адрес HTTP(S)'))
})

test('DSH controls are found when DSH is in Chinese', () => {
  assert.ok(constant('SIDEBAR_TOGGLE_LABEL').test('打开侧边栏'))
  assert.ok(constant('SIDEBAR_TOGGLE_LABEL').test('收起侧边栏'))
  assert.ok(constant('NEW_SESSION_LABEL').test('新建会话'))
  assert.ok(constant('WORKSPACE_NEW_SESSION_LABEL').test('在“dsh-mobile”中新建会话'))
  assert.ok(constant('PHONE_HIDDEN_LABELS').includes('更多打开方式'))
})

test('the counts in the header are not mistaken across kinds', () => {
  assert.ok(!constant('HEADER_JOBS').test('Выполняется субагентов: 2'))
  assert.ok(!constant('HEADER_SUBAGENTS').test('Выполняется фоновых заданий: 3'))
})

test('the gateway page for an unpaired browser follows Accept-Language', () => {
  assert.equal(pickPageLanguage('ru-RU,ru;q=0.9,en;q=0.8'), 'ru')
  assert.equal(pickPageLanguage('de-DE,zh-CN;q=0.7,ja;q=0.9'), 'ja')
  assert.equal(pickPageLanguage('fr'), 'en')
  assert.equal(pickPageLanguage(undefined), 'en')
  assert.equal(pickPageLanguage('ru;q=0,en'), 'en')
  const ru = unauthorizedHtml('ru')
  assert.match(ru, /<html lang="ru">/)
  assert.match(ru, /Подключить телефон/)
  assert.match(unauthorizedHtml('ja'), /スマホを接続/)
})
