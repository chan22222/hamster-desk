import assert from 'node:assert/strict'
import test from 'node:test'
import { mentionOf, pathFrom } from '../../src/sidebar/mention'

test('a file under the terminal folder is named from it, with forward slashes', () => {
  assert.equal(mentionOf('D:\\work\\shop\\src\\cart\\cart.ts', 'D:\\work\\shop'), '@src/cart/cart.ts ')
  assert.equal(mentionOf('D:\\work\\shop\\a.ts', 'd:\\Work\\shop\\'), '@a.ts ') // Windows does not tell the case apart
  assert.equal(mentionOf('/home/me/shop/a.ts', '/home/me/shop'), '@a.ts ')
  assert.equal(mentionOf('C:\\a.ts', 'C:\\'), '@a.ts ')
})

test('a file elsewhere keeps its whole path; a folder that only starts the same is elsewhere', () => {
  assert.equal(mentionOf('D:\\work\\shop-old\\a.ts', 'D:\\work\\shop'), '@D:/work/shop-old/a.ts ')
  assert.equal(mentionOf('E:\\notes.md', 'D:\\work\\shop'), '@E:/notes.md ')
  assert.equal(mentionOf('E:\\notes.md', ''), '@E:/notes.md ')
})

test('a path with a space is quoted', () => {
  assert.equal(mentionOf('D:\\work\\shop\\docs\\할인 정책.md', 'D:\\work\\shop'), '@"docs/할인 정책.md" ')
})

test('a review comment names its file from the terminal folder, whichever part of the repository that is', () => {
  assert.equal(pathFrom('D:/work/repo/src/index.ts', 'D:\\work\\repo'), 'src/index.ts')
  // `src/index.ts` alone would be packages/app/src/index.ts to a session in there
  assert.equal(pathFrom('D:/work/repo/src/index.ts', 'D:\\work\\repo\\packages\\app'), 'D:/work/repo/src/index.ts')
})
