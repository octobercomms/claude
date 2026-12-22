<?php
/**
 * Not found.
 */

declare(strict_types=1);

get_header();
?>
<section class="columns columns--right wrapper margin-bottom margin-top">
    <div class="is-sticky reveal">
        <h1 class="txt-large txt-uppercase heading-margin-bottom">Page not found</h1>
    </div>
    <div class="txt-medium body-copy reveal">
        <p>That page is not here. It may have moved.</p>
        <p>
            <a href="<?php echo esc_url((string) get_post_type_archive_link('project')); ?>">Browse all projects</a>,
            or <a href="<?php echo esc_url(home_url('/')); ?>">start from the beginning</a>.
        </p>
        <?php get_search_form(); ?>
    </div>
</section>
<?php get_footer();
