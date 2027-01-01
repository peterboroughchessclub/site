import { Link, useParams } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { ask, newsSource, useAnswer, useSource } from '../app/service';
import { useSession } from '../app/session';
import { showDay } from '../core/days';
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
      <article className="prose wide" dangerouslySetInnerHTML={{ __html: newsHtml(post.body) }} />
      <p><Link to="/news/">All news</Link></p>
    </Page>
  );
}
