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
    <section class="columns">
        <div>
            <h2 class="txt-medium txt-uppercase">Subscribe</h2>
        </div>
        <div class="txt-medium">
            <p>Keep in the loop with news, stories and updates from The Davidson Prize.</p>
            <?php
            // The signup form posts to Mailchimp, as it does on the live site.
            // The list details are an option rather than markup so they can be
            // changed without editing a template.
            $action = (string) get_option('davidson_mailchimp_action', '');
            if ($action !== '') :
                ?>
                <form class="form" action="<?php echo esc_url($action); ?>" method="post" target="_blank">
                    <label class="screen-reader-text" for="mce-EMAIL">Email address</label>
                    <input class="form__input" id="mce-EMAIL" type="email" name="EMAIL" placeholder="Email address" required>
                    <button class="button" type="submit">Sign up</button>
                </form>
            <?php endif; ?>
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
