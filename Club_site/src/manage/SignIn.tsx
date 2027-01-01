import { Page } from '../app/Page';
import { signIn } from '../app/session';
import { RecordForm, type Field } from './RecordForm';

const FIELDS: Field[] = [
  { name: 'name', label: 'Name', required: true, autoComplete: 'username' },
  { name: 'password', label: 'Password', type: 'password', required: true, autoComplete: 'current-password' },
];

export function SignIn() {
  return (
    <Page title="Sign in" intro="For the people who keep the results and the news up to date. Everything else on this website needs no account.">
      <div className="narrow">
        <RecordForm
          fields={FIELDS} initial={{ name: '', password: '' }} saveLabel="Sign in"
          save={({ name, password }) => signIn(String(name), String(password))}
        />
      </div>
    </Page>
  );
}
