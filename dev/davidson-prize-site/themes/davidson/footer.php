<?php
/**
 * Site footer.
 */

declare(strict_types=1);

$partner = null;
$year = davidson_current_year();
if ($year) {
    $partner_id = (int) get_post_meta($year->ID, 'creative_partner', true);
    $partner = $partner_id ? get_post($partner_id) : null;
}
?>
</main>

<footer class="wrapper slant slant--footer">
    <?php $home = davidson_home_content(); ?>
    <section class="columns large-margin-bottom">
        <div class="reveal">
            <h2 class="txt-large txt-uppercase small-margin-bottom">
                <?php
                echo esc_html($home['newsletter_heading'] !== ''
                    ? $home['newsletter_heading']
                    : __('Sign up to the Davidson Prize newsletter', 'davidson'));
                ?>
            </h2>
        </div>
        <div class="txt-medium reveal">
            <p>
                <?php
                echo esc_html($home['newsletter_blurb'] !== ''
                    ? $home['newsletter_blurb']
                    : __('Keep in the loop with news, stories and updates about the prize.', 'davidson'));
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
            ?>
            <form class="form" action="<?php echo esc_url($action); ?>" method="post"
                  <?php echo $action !== '' ? 'target="_blank"' : 'data-unconfigured="1"'; ?>>
                <label class="screen-reader-text" for="mce-EMAIL"><?php esc_html_e('Email address', 'davidson'); ?></label>
                <input class="form__input" id="mce-EMAIL" type="email" name="EMAIL"
                       placeholder="<?php esc_attr_e('Email address', 'davidson'); ?>" required>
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
        <?php if ($partner) : ?>
            <div>
                <p class="txt-medium txt-uppercase">Creative partner</p>
                <?php
                $site = (string) get_post_meta($partner->ID, 'website', true);
                $name = esc_html($partner->post_title);
                echo $site !== ''
                    ? '<p><a href="' . esc_url($site) . '">' . $name . '</a></p>'
                    : '<p>' . $name . '</p>';
                ?>
            </div>
        <?php endif; ?>

        <div>
            <?php
            wp_nav_menu([
                'theme_location' => 'footer',
                'container'      => false,
                'menu_class'     => 'footer__list',
                'depth'          => 1,
                'fallback_cb'    => false,
            ]);
            ?>
            <p class="txt-small">
                The Alan Davidson Foundation is a registered charity in England and Wales,
                number 1160259.
            </p>
        </div>
    </section>
</footer>

<?php wp_footer(); ?>
</body>
</html>
