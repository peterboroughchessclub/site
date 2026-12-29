import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

// The default of one second is too short when the computer is busy with other things.
configure({ asyncUtilTimeout: 4000 });

// Testing Library only cleans up automatically when test globals are enabled.
afterEach(cleanup);
