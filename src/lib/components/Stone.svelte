<!-- A stippled whetstone, with the cutting edge and its construction lines. -->
<svg viewBox="0 0 520 300" fill="none" aria-hidden="true">
	<defs>
		<linearGradient id="top" x2="1" y2=".2">
			<stop stop-color="#b2b4ad"/><stop offset=".44" stop-color="#818786"/><stop offset="1" stop-color="#565e60"/>
		</linearGradient>
		<linearGradient id="side">
			<stop stop-color="#43494c"/><stop offset=".58" stop-color="#262c2f"/><stop offset="1" stop-color="#151a1b"/>
		</linearGradient>
		<linearGradient id="steel" gradientUnits="userSpaceOnUse" x1="140" y1="170" x2="482" y2="10">
			<stop stop-color="#313738"/><stop offset=".16" stop-color="#737b7f"/><stop offset=".3" stop-color="#d4d8d5"/>
			<stop offset=".48" stop-color="#fafbf6"/><stop offset=".54" stop-color="#d7dddc"/><stop offset=".78" stop-color="#848d8f"/><stop offset="1" stop-color="#454d50"/>
		</linearGradient>
		<linearGradient id="bevel" x2=".95" y2=".15">
			<stop stop-color="#fff"/><stop offset=".3" stop-color="#9da4a6"/><stop offset=".56" stop-color="#4f595e"/><stop offset=".88" stop-color="#fff"/>
		</linearGradient>
		<pattern id="engrave" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
			<path d="M0 0V4" stroke="currentColor" stroke-width="1.5"/>
		</pattern>
		<filter id="grit" color-interpolation-filters="sRGB">
			<feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch"/>
			<feColorMatrix type="saturate" values="0"/>
			<feComponentTransfer><feFuncR type="linear" slope="3" intercept="-1"/><feFuncG type="linear" slope="3" intercept="-1"/><feFuncB type="linear" slope="3" intercept="-1"/></feComponentTransfer>
			<feComposite in2="SourceGraphic" operator="in"/>
		</filter>
	</defs>
	<g stroke="currentColor" stroke-width=".75" opacity=".45">
		<circle cx="284" cy="148" r="127"/>
		<circle cx="284" cy="148" r="119" stroke-dasharray="1 6"/>
		<path d="M284 8v278M65 148h420M30 198 482 96M84 220 409 14" stroke-dasharray="4 5"/>
		<path d="M4 197 438 99M100 260l392-89M76 90h70M81 85v10m355 125h38m-19-19v38"/>
		{#each Array(19) as _, i}
			<path transform="rotate({-80 + i * 5} 284 148)" d={i % 3 ? 'M284 21v5' : 'M284 18v12'} />
		{/each}
	</g>
	<circle cx="284" cy="148" r="92" fill="#e56437"/>
	<circle cx="284" cy="148" r="92" fill="black" filter="url(#grit)" opacity=".18"/>
	<path d="M17 234 358 157 470 192 127 268Z" fill="url(#engrave)" opacity=".32"/>
	<path d="M55 223 371 150 453 191 152 260Z" fill="#121619" opacity=".3"/>
	<path d="M69 176 360 110 453 141 161 209Z" fill="url(#top)"/>
	<path d="M69 176 161 209V253L69 219Z" fill="#505657"/>
	<path d="M161 209 453 141V185L161 253Z" fill="url(#side)"/>
	<path d="M69 176 360 110 453 141V185L161 253 69 219Z" fill="black" filter="url(#grit)" opacity=".36"/>
	<path d="m69 176 92 33 292-68M161 209v44" stroke="#f8f6e8" stroke-opacity=".65"/>
	<path d="m69 213 92 34 292-68" stroke="#111619" stroke-width="2" opacity=".5"/>
	<path d="m157 200 249-57m-264 53 255-58m-269 53 245-57m-251 51 228-52" stroke="white" opacity=".32" stroke-width=".65"/>
	<path d="M134 174 288 130l84-6-131 38Z" fill="#23292b" opacity=".6"/>
	<path d="M121 175 449-32h120L249 152Z" fill="url(#steel)" stroke="#40484a" stroke-width=".8"/>
	<path d="M121 175 528-32h41L249 152Z" fill="url(#bevel)"/>
	<path d="M121 175 449-32h18L173 153Z" fill="#262b2c"/>
	<path d="M121 175 249 152 569-32" stroke="#fffef6" stroke-width="2"/>
	<path d="M133 171 528-32" stroke="white" opacity=".8"/>
	<path d="M127 174 52 188m88-17-41-6m38 12-29 12m119-35-29 13" stroke="#f6a66f" stroke-width="1.4"/>
	<path d="M109 173h25m-13-12v26" stroke="#fffaf0"/>
</svg>

<style>
	svg { display: block; width: 100%; height: auto; overflow: visible; color: var(--muted); }
</style>
