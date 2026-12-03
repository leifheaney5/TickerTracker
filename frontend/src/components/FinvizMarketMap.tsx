const mapUrl = 'https://finviz.com/map?t=sec_all&st=d1'
const embedUrl = 'https://finviz.com/widgets/map?t=sec_all&st=d1&equal_size=false&theme=dark'

export function FinvizMarketMap() {
  return (
    <section className="market-panel" aria-labelledby="finviz-map-title">
      <div className="market-panel-heading">
        <div>
          <h2 id="finviz-map-title">Full U.S. stock market</h2>
          <p className="market-muted">One-day performance · sized by market cap</p>
        </div>
        <a className="market-map-source" href={mapUrl} target="_blank" rel="noopener noreferrer"
          data-testid="finviz-market-map-source">Market map by FINVIZ</a>
      </div>
      <iframe className="market-map-embed" data-testid="finviz-market-map"
        title="Finviz All Stocks heatmap" src={embedUrl} loading="lazy"
        referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
    </section>
  )
}
