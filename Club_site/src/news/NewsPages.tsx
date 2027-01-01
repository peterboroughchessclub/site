import { Link, useParams } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { ask, newsSource, useAnswer, useSource } from '../app/service';
import { useSession } from '../app/session';
import { showDay, today } from '../core/days';
import type { NewsItem, NewsPost } from '../core/types';
import { newsHtml } from './markdown';

export function NewsList({ posts }: { posts: NewsItem[] }) {
  return (
    <ul className="news">
      {posts.map(({ id, title, slug, publishedOn, summary }) => (
        <li key={id}>
          <time className="muted small" dateTime={publishedOn}>{showDay(publishedOn, 'long')}</time>
          <h3><Link to={`/news/${slug}/`}>{title}</Link></h3>
          {summary && <p className="muted">{summary}</p>}
        </li>
      ))}
    </ul>
  );
}

export const isImportant = ({ importantUntil }: NewsItem) => importantUntil !== null && importantUntil >= today();

/** What visitors must know now, such as a cancelled evening. Goes away by itself after its last day. */
export function Notices({ posts }: { posts: NewsItem[] }) {
  return posts.filter(isImportant).map(({ id, title, slug, summary, hasText }) => (
    <section key={id} className="important" aria-label="Important">
      <p className="label">Important</p>
      <h2>{title}</h2>
      {summary && <p className="lines">{summary}</p>}
      {hasText === 1 && <Link to={`/news/${slug}/`}>Read more <span className="visually-hidden">about {title}</span></Link>}
    </section>
  ));
}

export function NewsPage() {
  const { data, error, retry } = useSource(newsSource);
  const session = useSession();
  return (
    <Page title="Club news" intro="Event write-ups, results round-ups and club notices." actions={session && <Link className="button" to="/manage/news/">Write or edit</Link>}>
      {!data && <Waiting error={error} retry={retry} />}
      {data && (data.length > 0 ? <NewsList posts={data} /> : <p className="empty">No news posted yet.</p>)}
    </Page>
  );
}

export function PostPage() {
  const { slug = '' } = useParams();
  const { data: post, error, retry } = useAnswer<NewsPost>(ask, `/news/${encodeURIComponent(slug)}`);
  const session = useSession();
  if (!post) return <Page title="News"><Waiting error={error} retry={retry} /></Page>;
  return (
    <Page title={post.title} actions={session && <Link className="button" to={`/manage/news/${String(post.id)}/`}>Edit</Link>} intro={<time dateTime={post.publishedOn}>{showDay(post.publishedOn, 'long')}</time>}>
      {/* A short notice may have no more than its summary. */}
      {post.body ? <article className="prose wide" dangerouslySetInnerHTML={{ __html: newsHtml(post.body) }} /> : <p className="lines">{post.summary}</p>}
      <p><Link to="/news/">All news</Link></p>
    </Page>
  );
}
