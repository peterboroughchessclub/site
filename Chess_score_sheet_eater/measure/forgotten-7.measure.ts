import { it } from 'vitest';
import { measureForgottenRows } from './forgotten-rows';

it('finds rows taken out of sheet 7', () => measureForgottenRows(7, 1));
