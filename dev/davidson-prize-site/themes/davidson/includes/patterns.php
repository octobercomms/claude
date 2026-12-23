<?php

/**
 * The sections of the site, as things a person can insert.
 *
 * The layouts here are the live site's own: the sticky heading beside prose,
 * the full-width image, the key-date list, the quote. They were only ever
 * available by writing a template, which meant any new page was a developer
 * job and the rebuild risked being as closed as the CMS it replaces.
 *
 * Each pattern emits the stylesheet's own class names, so a page built from
 * them looks like the Davidson Prize rather than like the editor's defaults.
 * That is the whole reason for doing this with patterns instead of a page
 * builder, which brings its own markup and loses the design on first edit.
 */

declare(strict_types=1);

function davidson_register_patterns(): void
{
    if (!function_exists('register_block_pattern')) {
        return;
    }

    register_block_pattern_category('davidson', ['label' => 'Davidson Prize']);

    $patterns = [
        'heading-and-prose' => [
            'title'       => 'Heading beside text',
            'description' => 'A heading that stays in place while the text beside it scrolls. The main building block of the site.',
            'content'     => '
<!-- wp:group {"tagName":"section","className":"columns columns--right wrapper margin-bottom","layout":{"type":"default"}} -->
<section class="wp-block-group columns columns--right wrapper margin-bottom">
<!-- wp:group {"className":"is-sticky reveal","layout":{"type":"default"}} -->
<div class="wp-block-group is-sticky reveal">
<!-- wp:heading {"className":"txt-large txt-uppercase heading-margin-bottom"} -->
<h2 class="wp-block-heading txt-large txt-uppercase heading-margin-bottom">Section heading</h2>
<!-- /wp:heading -->
</div>
<!-- /wp:group -->
<!-- wp:group {"className":"txt-medium large-margin-bottom body-copy reveal","layout":{"type":"default"}} -->
<div class="wp-block-group txt-medium large-margin-bottom body-copy reveal">
<!-- wp:paragraph -->
<p>Replace this with the text for this section.</p>
<!-- /wp:paragraph -->
</div>
<!-- /wp:group -->
</section>
<!-- /wp:group -->',
        ],

        'full-width-image' => [
            'title'       => 'Full-width image',
            'description' => 'One image across the page, with a caption underneath.',
            'content'     => '
<!-- wp:group {"tagName":"section","className":"wrapper margin-bottom reveal","layout":{"type":"default"}} -->
<section class="wp-block-group wrapper margin-bottom reveal">
<!-- wp:image {"sizeSlug":"davidson-hero","className":"img-wrapper"} -->
<figure class="wp-block-image size-davidson-hero img-wrapper"><img alt=""/><figcaption class="wp-element-caption txt-small">Describe what this image shows.</figcaption></figure>
<!-- /wp:image -->
</section>
<!-- /wp:group -->',
        ],

        'two-images' => [
            'title'       => 'Two images side by side',
            'description' => 'A pair of images in one row, stacking on a phone.',
            'content'     => '
<!-- wp:group {"tagName":"section","className":"wrapper margin-bottom reveal","layout":{"type":"default"}} -->
<section class="wp-block-group wrapper margin-bottom reveal">
<!-- wp:columns -->
<div class="wp-block-columns">
<!-- wp:column -->
<div class="wp-block-column"><!-- wp:image {"className":"img-wrapper"} -->
<figure class="wp-block-image img-wrapper"><img alt=""/></figure>
<!-- /wp:image --></div>
<!-- /wp:column -->
<!-- wp:column -->
<div class="wp-block-column"><!-- wp:image {"className":"img-wrapper"} -->
<figure class="wp-block-image img-wrapper"><img alt=""/></figure>
<!-- /wp:image --></div>
<!-- /wp:column -->
</div>
<!-- /wp:columns -->
</section>
<!-- /wp:group -->',
        ],

        'key-dates' => [
            'title'       => 'Key dates',
            'description' => 'A list of dates and what happens on them, as the home page uses.',
            'content'     => '
<!-- wp:group {"tagName":"section","className":"columns columns--right wrapper margin-bottom reveal","layout":{"type":"default"}} -->
<section class="wp-block-group columns columns--right wrapper margin-bottom reveal">
<!-- wp:group {"className":"is-sticky","layout":{"type":"default"}} -->
<div class="wp-block-group is-sticky">
<!-- wp:heading {"className":"txt-large txt-uppercase heading-margin-bottom"} -->
<h2 class="wp-block-heading txt-large txt-uppercase heading-margin-bottom">Key dates</h2>
<!-- /wp:heading -->
</div>
<!-- /wp:group -->
<!-- wp:group {"className":"txt-medium key-dates","layout":{"type":"default"}} -->
<div class="wp-block-group txt-medium key-dates">
<!-- wp:paragraph --><p><strong>Stage 1 deadline</strong><br>Monday 2 March 2026</p><!-- /wp:paragraph -->
<!-- wp:paragraph --><p><strong>Stage 2 deadline</strong><br>Thursday 21 May 2026, 18:00 BST</p><!-- /wp:paragraph -->
<!-- wp:paragraph --><p><strong>Winner announced</strong><br>June 2026</p><!-- /wp:paragraph -->
</div>
<!-- /wp:group -->
</section>
<!-- /wp:group -->',
        ],

        'pull-quote' => [
            'title'       => 'Large quote',
            'description' => 'A quotation set large, as the judges\' comments are on a project page.',
            'content'     => '
<!-- wp:group {"tagName":"section","className":"columns columns--right wrapper margin-bottom reveal","layout":{"type":"default"}} -->
<section class="wp-block-group columns columns--right wrapper margin-bottom reveal">
<!-- wp:quote {"className":"txt-medium judge-quote"} -->
<blockquote class="wp-block-quote txt-medium judge-quote"><!-- wp:paragraph -->
<p>The quotation goes here.</p>
<!-- /wp:paragraph --><cite>Who said it</cite></blockquote>
<!-- /wp:quote -->
</section>
<!-- /wp:group -->',
        ],
    ];

    foreach ($patterns as $slug => $pattern) {
        register_block_pattern("davidson/$slug", [
            'title'       => $pattern['title'],
            'description' => $pattern['description'],
            'categories'  => ['davidson'],
            'content'     => trim($pattern['content']),
        ]);
    }
}
add_action('init', 'davidson_register_patterns');

/**
 * The editor is given the site's own stylesheet, so a section looks in the
 * editor the way it will look on the page. Without it a person arranges
 * blocks against the editor's defaults and only finds out what they built
 * after publishing.
 */
function davidson_editor_styles(): void
{
    add_theme_support('editor-styles');
    add_theme_support('align-wide');
    add_theme_support('responsive-embeds');
    add_editor_style('assets/styles/build/site.css');
    add_editor_style('assets/styles/build/additions.css');
}
add_action('after_setup_theme', 'davidson_editor_styles');

/**
 * The editor's colour and size controls, set to the site's own palette.
 *
 * Without this the picker offers WordPress's defaults, which are not the
 * Prize's colours, and the quickest way to put something off-brand on the
 * page is to offer a colour that does not belong to it.
 */
function davidson_editor_palette(): void
{
    add_theme_support('disable-custom-colors');
    add_theme_support('editor-color-palette', [
        ['name' => 'Teal',   'slug' => 'teal',   'color' => '#78e6d0'],
        ['name' => 'Grey',   'slug' => 'grey',   'color' => '#d9d9d9'],
        ['name' => 'Purple', 'slug' => 'purple', 'color' => '#685bc7'],
        ['name' => 'Green',  'slug' => 'green',  'color' => '#00bf6f'],
        ['name' => 'Amber',  'slug' => 'amber',  'color' => '#f2a900'],
        ['name' => 'Black',  'slug' => 'black',  'color' => '#000000'],
        ['name' => 'White',  'slug' => 'white',  'color' => '#ffffff'],
    ]);
}
add_action('after_setup_theme', 'davidson_editor_palette');
