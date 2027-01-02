<?php
/**
 * Site header.
 *
 * The logo is the h1 on the front page only. On the live site every page's h1
 * is "The Davidson Prize", including the results index which has seven of them,
 * so a screen reader hears the same heading everywhere and the real page title
 * is not a heading at all.
 */

declare(strict_types=1);
?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
    <meta charset="<?php bloginfo('charset'); ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <?php wp_head(); ?>
</head>
<body <?php body_class(); ?>>
<?php wp_body_open(); ?>

<a class="skip-link screen-reader-text" href="#main">Skip to content</a>

<?php
// "background-inherit" gives the fixed header the page's own background
// colour. The design defines it and the live site adds it from JavaScript,
// which I had missed: without it the header is transparent and every page
// scrolls its own text up through the logo.
//
// It is written into the markup rather than added by script, so it holds
// before JavaScript runs and on a page where JavaScript never does.
?>
<?php
// The header has three states on the home page and one everywhere else, so the
// class that fixes its colour is written here only where it does not change.
//
// On the home page the live site runs: transparent at the very top, amber
// (.home-scroll) as soon as the page moves, then .background-inherit once the
// hero has gone up behind the header, from which point the colour follows the
// band on screen. Writing .background-inherit into the markup lost the first
// two of those: the header was solid mint from the top down.
$header_classes = ['header', 'wrapper', 'columns', 'txt-medium', 'txt-uppercase'];
if (!is_front_page()) {
    $header_classes[] = 'background-inherit';
}
?>
<header class="<?php echo esc_attr(implode(' ', $header_classes)); ?>">
    <div class="header__logo-wrapper">
        <?php
        $logo = sprintf(
            '<a class="nav-item" href="%s" rel="home">%s</a>',
            esc_url(home_url('/')),
            esc_html(get_bloginfo('name'))
        );
        if (is_front_page()) {
            printf('<h1 class="header__logo">%s</h1>', $logo);
        } else {
            printf('<div class="header__logo">%s</div>', $logo);
        }
        ?>
        <button class="header__menu-icon-wrapper" type="button">
            <span class="screen-reader-text">Menu</span>
            <svg class="header__menu-icon" width="18" height="18" viewBox="0 0 18 18"
                 xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
                <g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="square" stroke-width="2">
                    <path d="M9 1v16M1 9h16"></path>
                </g>
            </svg>
        </button>
    </div>

    <nav class="nav" aria-label="Primary">
        <div class="nav__inner">
            <?php
            // is-collapsed is the state the live list carries at rest; the
            // open state is added by script when the menu button is pressed.
            wp_nav_menu([
                'theme_location' => 'primary',
                'container'      => false,
                'menu_class'     => 'nav__list is-collapsed',
                'depth'          => 1,
                'fallback_cb'    => false,
            ]);
            ?>

            <?php echo davidson_social_links(); // escaped in the function ?>
        </div>
    </nav>
</header>

<main id="main">
