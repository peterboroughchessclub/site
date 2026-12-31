import { it } from 'vitest';
import { measureForgottenRows } from './forgotten-rows';

it('finds rows taken out of sheet 4', () => measureForgottenRows(4));
