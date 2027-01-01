import { Link, useNavigate, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useAnswer } from '../app/service';
import { askAsEditor, signIn, useSession, type User } from '../app/session';
import { passwordKey, SHORTEST_PASSWORD } from '../core/password';
import { RecordForm, type Field, type Values } from './RecordForm';

const NEW_PASSWORD: Field[] = [
  { name: 'password', label: 'New password', type: 'password', required: true, autoComplete: 'new-password', hint: `At least ${String(SHORTEST_PASSWORD)} characters. Nobody can look it up later, only set a new one.` },
  { name: 'again', label: 'The same once more', type: 'password', required: true, autoComplete: 'new-password' },
];

/** The service gets only a key and cannot see how good the password is, so that is checked here. */
async function newKey(userName: string, { password = '', again = '' }: Values): Promise<string> {
  if (String(password).length < SHORTEST_PASSWORD) throw new Error(`password: at least ${String(SHORTEST_PASSWORD)} characters`);
  if (password !== again) throw new Error('again: is not the same');
  return passwordKey(userName, String(password));
}

export function ChangePassword() {
  const session = useSession();
  const navigate = useNavigate();
  const name = session?.user.name ?? '';
  return (
    <Page title="Change my password" intro="You are then signed out everywhere else.">
      <div className="narrow">
        <RecordForm
          fields={[{ name: 'old', label: 'Old password', type: 'password', required: true, autoComplete: 'current-password' }, ...NEW_PASSWORD]}
          initial={{ old: '', password: '', again: '' }}
          save={async (values) => {
            const key = await newKey(name, values);
            await askAsEditor('/me/password', { method: 'PUT', body: { oldKey: await passwordKey(name, String(values['old'])), key } });
            await signIn(name, String(values['password']));
            await navigate('/manage/');
          }}
        />
      </div>
    </Page>
  );
}

export function Accounts() {
  const { data, error, retry } = useAnswer<User[]>(askAsEditor, '/users');
  return (
    <Page title="Accounts" intro="Everyone here can change results, news and polls. Administrators can also change accounts." actions={<Link className="button primary" to="/manage/accounts/new/">New account</Link>}>
      {!data && <Waiting error={error} retry={retry} />}
      {data && (
        <div className="table narrow">
          <table>
            <thead><tr><th>Name</th><th /></tr></thead>
            <tbody>{data.map((user) => <tr key={user.id}><td><Link to={`/manage/accounts/${String(user.id)}/`}>{user.name}</Link></td><td>{user.isAdmin === 1 && <span className="badge">Administrator</span>}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Page>
  );
}

export function NewAccount() {
  const navigate = useNavigate();
  return (
    <Page title="New account" intro="Tell the person the password yourself. They can change it after signing in.">
      <div className="narrow">
        <RecordForm
          fields={[{ name: 'name', label: 'Name', required: true, most: 60 }, ...NEW_PASSWORD, { name: 'isAdmin', label: 'Administrator: may also change accounts', type: 'check' }]}
          initial={{ name: '', password: '', again: '', isAdmin: false }}
          save={async (values) => {
            const name = String(values['name']).trim();
            await askAsEditor('/users', { method: 'POST', body: { name, key: await newKey(name, values), isAdmin: values['isAdmin'] } });
            await navigate('/manage/accounts/');
          }}
        />
      </div>
    </Page>
  );
}

export function ResetPassword() {
  const id = Number(useParams().id);
  const session = useSession();
  const navigate = useNavigate();
  const { data, error, retry } = useAnswer<User[]>(askAsEditor, '/users');
  if (!data) return <Page title="Account"><Waiting error={error} retry={retry} /></Page>;
  const user = data.find((one) => one.id === id);
  if (!user) return <NotFound />;
  // The own password needs the old one, and the own account cannot be deleted.
  if (id === session?.user.id) return <ChangePassword />;
  return (
    <Page title={user.name} intro="Set a new password if this person forgot theirs. It signs them out everywhere.">
      <div className="narrow">
        <RecordForm
          fields={NEW_PASSWORD} initial={{ password: '', again: '' }} saveLabel="Set the password"
          save={async (values) => {
            await askAsEditor(`/users/${String(id)}`, { method: 'PUT', body: { key: await newKey(user.name, values) } });
            await navigate('/manage/accounts/');
          }}
          remove={{
            question: `Delete the account of ${user.name}? Results and news stay as they are.`,
            run: async () => {
              await askAsEditor(`/users/${String(id)}`, { method: 'DELETE' });
              await navigate('/manage/accounts/');
            },
          }}
        />
      </div>
    </Page>
  );
}
