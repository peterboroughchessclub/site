import { expect, it } from 'vitest';
import { givenGame } from '../../src/core/chess/given-game';

it('reads the address that the club’s fixtures make', () => {
  // The website has a test for the same address: Club_site/tests/fixtures.test.ts
  expect(givenGame('#white=Florian+B.&black=%C3%96zer+%C3%96.&event=Div+1+%26+2&date=2027-01-14&round=3&result=1%2F2-1%2F2')).toEqual({
    tags: { White: 'Florian B.', Black: 'Özer Ö.', Event: 'Div 1 & 2', Date: '2027.01.14', Round: '3' },
    result: '1/2-1/2',
    photo: null,
  });
});

it('leaves out what makes no sense', () => {
  expect(givenGame('')).toBeNull();
  expect(givenGame('#white=Ann')).toBeNull();
  expect(givenGame(`#white=${'a'.repeat(500)}&black=%3Cb%3E&date=2027-13-01&round=x&result=2-0&photo=x`)).toEqual({
    tags: { White: 'a'.repeat(100), Black: 'b' },
    result: '*',
    photo: null,
  });
  expect(givenGame('#white=Ann&black=Bob&photo=ready')?.photo).toBe('ready');
});
