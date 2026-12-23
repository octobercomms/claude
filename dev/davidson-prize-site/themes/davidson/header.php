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
<header class="header background-inherit wrapper columns txt-medium txt-uppercase">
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

            <div class="nav__register-wrapper">
                <div class="nav__social">
                    <ul class="social-icons">
                    <li>
                    <a href="https://twitter.com/davidsonprize"><span class="screen-reader-text">Twitter</span>
                    <svg aria-hidden="true" focusable="false" width="25" height="20" viewBox="0 0 25 20" xmlns="http://www.w3.org/2000/svg">
                    <path d="M7.862 20c9.435 0 14.594-7.694 14.594-14.365 0-.219-.005-.437-.015-.653A10.346 10.346 0 0025 2.368c-.919.402-1.908.672-2.945.795A5.081 5.081 0 0024.31.37a10.38 10.38 0 01-3.257 1.225A5.162 5.162 0 0017.31 0c-2.833 0-5.13 2.261-5.13 5.049 0 .396.045.781.133 1.15A14.64 14.64 0 011.74.926a4.97 4.97 0 00-.695 2.537c0 1.752.906 3.298 2.283 4.203a5.154 5.154 0 01-2.323-.632l-.001.065c0 2.445 1.768 4.487 4.115 4.95a5.217 5.217 0 01-2.317.086c.653 2.006 2.547 3.466 4.792 3.507a10.396 10.396 0 01-6.37 2.161c-.414 0-.823-.023-1.224-.07A14.69 14.69 0 007.862 20" fill="#000" fill-rule="evenodd"/>
                    </svg>
                    </a>
                    </li>
                    <li>
                    <a href="https://www.instagram.com/thedavidsonprize/"><span class="screen-reader-text">Instagram</span>
                    <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
                    <defs>
                    <path id="a" d="M0 .0061858h19.9936905v19.5993231H0z"/>
                    </defs>
                    <g fill="none" fill-rule="evenodd">
                    <g>
                    <mask id="b" fill="#fff">
                    <use xlink:href="#a"/>
                    </mask>
                    <path d="M9.99686508.0061858c-2.715 0-3.05543651.0112823-4.12170635.05897915-1.06404762.04758015-1.79075397.2132742-2.42662698.45557112-.65738096.25042795-1.21488096.58555089-1.77067461 1.13040772-.55575397.54489574-.89757936 1.09146436-1.15301587 1.73595549-.24714286.62340492-.4161508 1.33586213-.46468254 2.37904607C.01150793 6.81150794 0 7.14526922 0 9.80703392 0 12.4687597.01150794 12.802521.06015873 13.8478836c.04853175 1.0431839.21753968 1.7556411.46468254 2.3790461.2554365.6444911.5972619 1.1910597 1.15301587 1.7359555.55579365.5448568 1.11329365.8799797 1.77067461 1.1304466.63587301.242258 1.36257936.407952 2.42662698.4555322 1.06626984.0476968 1.40670635.0589791 4.12170635.0589791 2.71496032 0 3.05539682-.0112823 4.12166662-.0589791 1.0640477-.0475802 1.790754-.2132742 2.426627-.4555322.657381-.2504669 1.214881-.5855898 1.7706746-1.1304466.555754-.5448958.8975794-1.0914644 1.1530556-1.7359555.2471032-.623405.4161111-1.3358622.4646428-2.3790461.0486508-1.0453626.0601588-1.3791239.0601588-4.04084968 0-2.6617647-.011508-2.99552598-.0601588-4.04088857-.0485317-1.04318394-.2175396-1.75564115-.4646428-2.37904607-.2554762-.64449113-.5973016-1.19105975-1.1530556-1.73595549-.5557936-.54485683-1.1132936-.87997977-1.7706746-1.13040772-.635873-.24229692-1.3625793-.40799097-2.426627-.45557112C13.0522619.0174681 12.7118254.00618581 9.99686508.00618581zm0 1.76591193c2.66924602 0 2.98543652.00999844 4.03956352.05715064.9746825.04357298 1.5040079.20323685 1.8562698.3374572.466627.17779334.7996429.39017274 1.1494445.73315437.3498412.34294274.5664682.66942889.7478174 1.12690632.1369048.34535481.2997619.86430128.3442064 1.8198724.0480952 1.03345782.0582936 1.34344849.0582936 3.96039526 0 2.61690788-.0101984 2.92689858-.0582936 3.96035638-.0444445.9555711-.2073016 1.4745176-.3442064 1.8198724-.1813492.4574774-.3979762.7839636-.7478174 1.1269063-.3498016.3429816-.6828175.555361-1.1494445.7331544-.3522619.1342203-.8815873.2938842-1.8562698.3374572-1.0539683.0471522-1.3701191.0571506-4.03956352.0571506-2.66948413 0-2.98559524-.0099984-4.03960318-.0571506-.97468253-.043573-1.50400793-.2032369-1.85626984-.3374572-.46662698-.1777934-.79964285-.3901728-1.14944444-.7331544-.34980159-.3429427-.56646825-.6694289-.74781746-1.1269063-.13690476-.3453548-.29976191-.8643013-.34420635-1.8198724-.04809524-1.0334578-.05829365-1.3434485-.05829365-3.96035638 0-2.61694677.01019841-2.92693744.05829365-3.96039526.04444444-.95557112.20730159-1.47451759.34420635-1.8198724.18134921-.45747743.39797619-.78396358.74781746-1.12690632.34980159-.34298163.68281746-.55536103 1.14944444-.73315437.35226191-.13422035.88158731-.29388422 1.85626984-.3374572 1.05412699-.0471522 1.37031747-.05715064 4.03960318-.05715064z" fill="#0A0B09" mask="url(#b)"/>
                    </g>
                    <path d="M10.0000193 13.2456161c-1.79253193 0-3.24563537-1.4531035-3.24563537-3.2455968 0-1.79253193 1.45310344-3.24563537 3.24563537-3.24563537 1.7924933 0 3.2455968 1.45310344 3.2455968 3.24563537 0 1.7924933-1.4531035 3.2455968-3.2455968 3.2455968zm0-8.2456161C7.23855849 5 5 7.23855849 5 10.0000193 5 12.7614415 7.23855849 15 10.0000193 15 12.7614415 15 15 12.7614415 15 10.0000193 15 7.23855849 12.7614415 5 10.0000193 5zM16.3636364 5.00002255c0 .7531226-.6105364 1.36361381-1.363659 1.36361381-.7530774 0-1.3636138-.61049121-1.3636138-1.36361381 0-.75312259.6105364-1.36365891 1.3636138-1.36365891.7531226 0 1.363659.61053632 1.363659 1.36365891" fill="#0A0B09"/>
                    </g>
                    </svg>
                    </a>
                    </li>
                    <li>
                    <a href="https://www.linkedin.com/company/the-davidson-prize"><span class="screen-reader-text">LinkedIn</span>
                    <svg aria-hidden="true" focusable="false" aria-labelledby="simpleicons-linkedin-icon" role="img" xmlns="http://www.w3.org/2000/svg" height="24" width="24" viewBox="0 0 24 24"><title id="simpleicons-linkedin-icon">Linkedin icon</title><path d="M19 0h-14c-2.761 0-5 2.239-5 5v14c0 2.761 2.239 5 5 5h14c2.762 0 5-2.239 5-5v-14c0-2.761-2.238-5-5-5zm-11 19h-3v-11h3v11zm-1.5-12.268c-.966 0-1.75-.79-1.75-1.764s.784-1.764 1.75-1.764 1.75.79 1.75 1.764-.783 1.764-1.75 1.764zm13.5 12.268h-3v-5.604c0-3.368-4-3.113-4 0v5.604h-3v-11h3v1.765c1.396-2.586 7-2.777 7 2.476v6.759z"/></svg>
                    </a>
                    </li>
                    </ul>
                </div>
            </div>
        </div>
    </nav>
</header>

<main id="main">
