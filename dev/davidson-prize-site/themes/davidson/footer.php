<?php
/**
 * Site footer.
 *
 * Two sections, as on the live site. The first is the newsletter: a heading, two
 * paragraphs and the signup form. The second is a three-column baseline row
 * holding the logo and the creative partner credit, the list of standing links,
 * and the social icons.
 */

declare(strict_types=1);

$home = davidson_home_content();

// The creative partner is stored as a name and a URL on the prize year, which
// is the shape the importer reads out of the live site. An earlier version of
// this file read the same key as a post ID, so it was always 0 and the whole
// credit was skipped without complaint, in the footer and in the theme band
// both: one unread field, two holes in the page.
$partner = '';
$partner_url = '';
$partner_logo = 0;
$year = davidson_current_year();
if ($year) {
    $partner = (string) get_post_meta($year->ID, 'creative_partner', true);
    $partner_url = (string) get_post_meta($year->ID, 'creative_partner_url', true);
    $partner_logo = (int) get_post_meta($year->ID, 'creative_partner_logo', true);
}
?>
</main>

<footer class="wrapper slant slant--footer">
    <section class="columns">
        <div class="reveal">
            <h3 class="txt-large txt-uppercase small-margin-bottom">
                <?php
                // Two wordings, as on the live site: the full "Sign up to The
                // Davidson Prize Newsletter" on a wide screen, the shorter
                // "Subscribe to our Newsletter" on a phone, where the long one
                // runs to five lines. Both are in the markup and the
                // stylesheet shows one, so there is nothing to measure in JS.
                $news_wide = $home['newsletter_heading'] !== ''
                    ? $home['newsletter_heading']
                    : __("Sign up to The\nDavidson Prize\nNewsletter", 'davidson');
                $news_narrow = $home['newsletter_heading_mobile'] !== ''
                    ? $home['newsletter_heading_mobile']
                    : __("Subscribe to our\nNewsletter", 'davidson');
                ?>
                <span class="desktop-only"><?php echo davidson_heading($news_wide); ?></span>
                <span class="mobile-only"><?php echo davidson_heading($news_narrow); ?></span>
            </h3>
        </div>
        <div class="txt-medium reveal">
            <p class="margin-bottom">
                <?php
                echo esc_html($home['newsletter_blurb'] !== ''
                    ? $home['newsletter_blurb']
                    : __('Keep in the loop with news, stories and updates about the prize.', 'davidson'));
                ?>
            </p>
            <p class="margin-bottom">
                <?php
                echo esc_html($home['footer_charity'] !== ''
                    ? $home['footer_charity']
                    : __('The Davidson Prize is organised by The Alan Davidson Foundation - Charity No 1160259', 'davidson'));
                ?>
            </p>
            <?php
            // The form posts to Mailchimp, as it does on the live site. The
            // list URL is a Customiser setting rather than markup so it can be
            // changed without editing a template.
            //
            // Until one is set the field still renders, because the live
            // footer has one and the page looks wrong without it, but the form
            // says so on submit rather than quietly dropping an address.
            $action = (string) get_option('davidson_mailchimp_action', '');
            $placeholder = $home['newsletter_placeholder'] !== ''
                ? $home['newsletter_placeholder']
                : __('Email Address', 'davidson');
            ?>
            <form class="form large-margin-bottom" action="<?php echo esc_url($action); ?>" method="post"
                  <?php echo $action !== '' ? 'target="_blank"' : 'data-unconfigured="1"'; ?>>
                <label class="screen-reader-text" for="mce-EMAIL"><?php echo esc_html($placeholder); ?></label>
                <input class="form__input margin-bottom" id="mce-EMAIL" type="email" name="EMAIL"
                       placeholder="<?php echo esc_attr($placeholder); ?>" required>
                <?php if ($home['newsletter_honeypot'] !== '') : ?>
                    <?php
                    // Mailchimp's own spam trap: a field a person never sees and
                    // never fills in, so anything arriving with it filled is a
                    // bot. The live form carries one and the name is particular
                    // to the list, so it comes from the same setting as the
                    // list URL rather than being written in here.
                    ?>
                    <div aria-hidden="true" style="position: absolute; left: -5000px;">
                        <input type="text" tabindex="-1" value=""
                               name="<?php echo esc_attr($home['newsletter_honeypot']); ?>">
                    </div>
                <?php endif; ?>
                <button class="button" type="submit">
                    <?php echo esc_html($home['newsletter_submit'] !== '' ? $home['newsletter_submit'] : __('Submit', 'davidson')); ?>
                </button>
                <p class="form__message txt-small" role="status" hidden>
                    <?php esc_html_e('The newsletter is not connected yet, so this address has not been saved.', 'davidson'); ?>
                </p>
            </form>
        </div>
    </section>

    <section class="columns columns--align-baseline pos-relative">
        <div>
            <a class="footer__logo" href="<?php echo esc_url(home_url('/')); ?>" rel="home">
                <span class="screen-reader-text"><?php echo esc_html(get_bloginfo('name')); ?></span>
                <?php echo davidson_logo_mark(); // mark-up built in the function ?>
            </a>

            <?php if ($partner !== '') : ?>
                <?php
                $credit = $partner_logo
                    ? wp_get_attachment_image($partner_logo, 'medium', false, [
                        'alt'     => sprintf(
                            /* translators: %s: the creative partner's name. */
                            __('%s, creative partner', 'davidson'),
                            $partner
                        ),
                        'loading' => 'lazy',
                    ])
                    : '<span class="txt-medium txt-uppercase">' . esc_html($partner) . '</span>';
                ?>
                <?php if ($partner_url !== '') : ?>
                    <a class="footer__partner" href="<?php echo esc_url($partner_url); ?>">
                        <?php echo $credit; // either an image tag or escaped text ?>
                    </a>
                <?php else : ?>
                    <span class="footer__partner"><?php echo $credit; ?></span>
                <?php endif; ?>
            <?php endif; ?>
        </div>

        <div>
            <?php
            // The standing links: the contact address, the three policy pages
            // and the agency credit. They are a menu rather than markup so the
            // wording and the order can be changed without touching a file, and
            // because two of the five point off the site.
            wp_nav_menu([
                'theme_location' => 'footer',
                'container'      => false,
                'menu_class'     => 'footer__list',
                'depth'          => 1,
                'fallback_cb'    => false,
            ]);
            ?>
        </div>

        <?php echo davidson_footer_social(); // escaped in the function ?>
    </section>
</footer>

<?php wp_footer(); ?>
</body>
</html>
