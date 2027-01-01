import { marked } from 'marked';
import { Link } from 'react-router';
import privacy from '../../../docs/score-sheet-privacy.md?raw';
import { Page } from '../app/Page';
import { newsSource, useSource } from '../app/service';
import { NewsList } from '../news/NewsPages';
import gallery from './gallery.html?raw';
import history from './history.html?raw';
import homeBottom from './home-bottom.html?raw';
import homeTop from './home-top.html?raw';
import trophies from './trophies.html?raw';
import tuition from './tuition.html?raw';

/** The text of these pages is in the .html files next to this one, so that changing it needs no React. */
function Text({ html, wide = false }: { html: string; wide?: boolean }) {
  return <div className={wide ? 'prose wide' : 'prose'} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Home() {
  const { data: news } = useSource(newsSource);
  return (
    <Page
      title="Peterborough Chess Club"
      intro="Founded in 1893. We meet on Thursday evenings at the Broadway Club, Peterborough. Visitors are welcome, and you don’t need to be a member to come along."
    >
      <Text wide html={homeTop} />
      {news && news.length > 0 && (
        <section className="prose wide">
          <h2>Latest news</h2>
          <NewsList posts={news.slice(0, 3)} />
          <p><Link to="/news/">All news</Link></p>
        </section>
      )}
      <Text wide html={homeBottom} />
    </Page>
  );
}

export function History() {
  return (
    <Page title="History" intro="Founded at The Bedford Coffee House on 30 August 1893, and playing in Peterborough ever since.">
      <Text html={history} />
    </Page>
  );
}

export function Trophies() {
  return (
    <Page title="Trophies" intro={<>The cups played for at the club. For current standings, see <Link to="/competitions/">Competitions</Link>.</>}>
      <Text html={trophies} />
    </Page>
  );
}

export function Tuition() {
  return (
    <Page
      title="Tuition"
      intro="Help for beginners reaching intermediate level, and guidance for intermediate players who want to improve. Free, and never obligatory."
    >
      <Text html={tuition} />
    </Page>
  );
}

export function Gallery() {
  return <Page title="Gallery" intro="Photographs from club nights and competitions."><Text wide html={gallery} /></Page>;
}

/** The score sheet reader links to this page. Its text stays with the earlier website until that is replaced. */
export function Privacy() {
  const text = privacy.replace(/^# .*\r?\n/, '');
  return <Page title="Score sheet reader: privacy"><Text html={marked.parse(text, { async: false })} /></Page>;
}
