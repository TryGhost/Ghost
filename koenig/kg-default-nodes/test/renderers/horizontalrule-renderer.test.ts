import assert from 'node:assert/strict';
import {assertPrettifiesTo, callRenderer, html} from '../test-utils/index.js';

describe('renderers/horizontalrule-renderer', function () {
    function getTestData(overrides = {}) {
        return {
            ...overrides
        };
    }

    function renderForWeb(data: Record<string, unknown>, options?: Record<string, unknown>) {
        return callRenderer('horizontalrule', data, options);
    }

    function renderForEmail(data: Record<string, unknown>, options?: Record<string, unknown>) {
        return callRenderer('horizontalrule', data, {...options, target: 'email'});
    }

    describe('web', function () {
        it('matches snapshot for default test data', async function () {
            const result = renderForWeb(getTestData());

            assert.ok(result.html);

            await assertPrettifiesTo(result.html, html`
                <hr />
            `);
        });
    });

    describe('email', function () {
        it('matches snapshot for default test data', async function () {
            const result = renderForEmail(getTestData(), {feature: {}});

            assert.ok(result.html);

            await assertPrettifiesTo(result.html, html`
                <table class="kg-card kg-hr-card" role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
                    <tbody>
                        <tr>
                            <td>
                                <!--[if !mso]><!-- -->
                                <hr style="display: none;" />
                                <!--<![endif]-->
                                <table class="kg-hr" role="presentation" border="0" cellpadding="0" cellspacing="0">
                                    <tbody>
                                        <tr>
                                            <td>&nbsp;</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </td>
                        </tr>
                    </tbody>
                </table>
            `);
        });

        const thinDivider = html`
            <table class="kg-card kg-hr-card" role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
                <tbody>
                    <tr>
                        <td>
                            <!--[if !mso]><!-- -->
                            <hr style="display: none;" />
                            <!--<![endif]-->
                            <table class="kg-hr" role="presentation" border="0" cellpadding="0" cellspacing="0">
                                <tbody>
                                    <tr>
                                        <td>&nbsp;</td>
                                    </tr>
                                </tbody>
                            </table>
                        </td>
                    </tr>
                </tbody>
            </table>
        `;

        it('renders today\'s thin line when no design is given', async function () {
            const result = renderForEmail(getTestData());

            await assertPrettifiesTo(result.html, thinDivider);
        });

        it('renders a thin line for the thin divider style', async function () {
            const result = renderForEmail(getTestData(), {design: {dividerStyle: 'thin', dividerColor: '#ff0000'}});

            await assertPrettifiesTo(result.html, thinDivider);
        });

        it('renders a thin line for an unknown divider style', async function () {
            const result = renderForEmail(getTestData(), {design: {dividerStyle: 'wavy'}});

            await assertPrettifiesTo(result.html, thinDivider);
        });

        it('renders three round dots in the divider colour for the dots style', async function () {
            const result = renderForEmail(getTestData(), {design: {dividerStyle: 'dots', dividerColor: '#ff0000'}});

            const dot = '<td width="4" height="4" bgcolor="#ff0000" style="width: 4px; height: 4px; padding: 0; background-color: #ff0000; border-radius: 50%; font-size: 0; line-height: 4px; mso-line-height-rule: exactly;"></td>';
            const gap = '<td width="10" height="4" style="width: 10px; height: 4px; padding: 0; font-size: 0; line-height: 4px; mso-line-height-rule: exactly;"></td>';

            await assertPrettifiesTo(result.html, html`
                <table class="kg-card kg-hr-card" role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
                    <tbody>
                        <tr>
                            <td>
                                <!--[if !mso]><!-- -->
                                <hr style="display: none;" />
                                <!--<![endif]-->
                                <table class="kg-hr-dots" role="presentation" align="center" width="32" border="0" cellpadding="0" cellspacing="0" style="width: 32px; margin: 0 auto;">
                                    <tbody>
                                        <tr>
                                            ${dot}${gap}${dot}${gap}${dot}
                                        </tr>
                                    </tbody>
                                </table>
                            </td>
                        </tr>
                    </tbody>
                </table>
            `);
        });

        it('renders a short centred bar with rounded ends in the divider colour for the short style', async function () {
            const result = renderForEmail(getTestData(), {design: {dividerStyle: 'short', dividerColor: '#ff0000'}});

            await assertPrettifiesTo(result.html, html`
                <table class="kg-card kg-hr-card" role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
                    <tbody>
                        <tr>
                            <td>
                                <!--[if !mso]><!-- -->
                                <hr style="display: none;" />
                                <!--<![endif]-->
                                <table class="kg-hr-short" role="presentation" align="center" width="48" border="0" cellpadding="0" cellspacing="0" style="width: 48px; margin: 0 auto;">
                                    <tbody>
                                        <tr>
                                            <td width="48" height="3" bgcolor="#ff0000" style="width: 48px; height: 3px; padding: 0; background-color: #ff0000; border-radius: 3px; font-size: 0; line-height: 3px; mso-line-height-rule: exactly;"></td>
                                        </tr>
                                    </tbody>
                                </table>
                            </td>
                        </tr>
                    </tbody>
                </table>
            `);
        });

        it('falls back to today\'s divider colour when none or an invalid one is given', function () {
            for (const dividerColor of [undefined, 'red;background:url(x)']) {
                const dots = renderForEmail(getTestData(), {design: {dividerStyle: 'dots', dividerColor}});
                assert.ok(dots.html.includes('bgcolor="#e0e7eb"'));
                assert.ok(!dots.html.includes('url('));

                const short = renderForEmail(getTestData(), {design: {dividerStyle: 'short', dividerColor}});
                assert.ok(short.html.includes('bgcolor="#e0e7eb"'));
            }
        });

        it('renders the same line on the web whatever the divider style', async function () {
            for (const dividerStyle of ['thin', 'dots', 'short']) {
                const result = renderForWeb(getTestData(), {design: {dividerStyle}});

                await assertPrettifiesTo(result.html, html`<hr />`);
            }
        });
    });
});
