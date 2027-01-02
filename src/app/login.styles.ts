
import { Colors, withAlpha } from '@/constants/theme';
import { StyleSheet } from 'react-native';

export const palette = Colors.dark;

export const styles = StyleSheet.create({
    screen: {
        flex: 1,
        backgroundColor: palette.background,
        overflow: 'hidden',
    },

    safeArea: {
        flex: 1,
    },

    backgroundGlow: {
        ...StyleSheet.absoluteFill,
    },

    glowTop: {
        position: 'absolute',
        width: 350,
        height: 350,
        borderRadius: 175,
        backgroundColor: withAlpha(palette.primary, 0.09),
        top: -200,
        right: -120,
    },

    glowBottom: {
        position: 'absolute',
        width: 280,
        height: 280,
        borderRadius: 140,
        backgroundColor: withAlpha(palette.primary, 0.045),
        bottom: -150,
        left: -130,
    },

    viewport: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
    },

    viewportCompact: {
        paddingVertical: 8,
    },

    container: {
        flex: 1,
        alignSelf: 'center',
        justifyContent: 'space-between',
        gap: 14,
    },

    containerCompact: {
        gap: 8,
    },

    containerVeryCompact: {
        gap: 5,
    },

    brandHeader: {
        alignItems: 'center',
        gap: 6,
        paddingTop: 2,
    },

    brandHeaderCompact: {
        gap: 4,
        paddingTop: 0,
    },

    logo: {
        width: 148,
        height: 56,
    },

    logoCompact: {
        width: 126,
        height: 46,
    },

    logoVeryCompact: {
        width: 110,
        height: 38,
    },

    brandSubtitle: {
        color: palette.textSecondary,
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 3,
    },

    brandSubtitleCompact: {
        fontSize: 9,
        letterSpacing: 2.4,
    },

    hero: {
        alignItems: 'center',
        gap: 12,
    },

    heroCompact: {
        gap: 8,
    },

    heroVeryCompact: {
        gap: 5,
    },

    eyebrow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 13,
        paddingVertical: 7,
        borderRadius: 30,
        borderWidth: 1,
        borderColor: withAlpha(palette.primary, 0.25),
        backgroundColor: withAlpha(palette.primary, 0.08),
    },

    eyebrowCompact: {
        paddingHorizontal: 11,
        paddingVertical: 5,
    },

    onlineDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        backgroundColor: palette.primary,
    },

    eyebrowText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 1.1,
        color: palette.primary,
    },

    eyebrowTextCompact: {
        fontSize: 9.5,
    },

    headline: {
        color: palette.text,
        fontSize: 40,
        lineHeight: 46,
        fontWeight: '800',
        letterSpacing: -1.5,
        textAlign: 'center',
    },

    headlineCompact: {
        fontSize: 32,
        lineHeight: 37,
        letterSpacing: -1.2,
    },

    headlineVeryCompact: {
        fontSize: 27,
        lineHeight: 32,
        letterSpacing: -1,
    },

    headlineAccent: {
        color: palette.primary,
    },

    description: {
        maxWidth: 320,
        color: palette.textSecondary,
        fontSize: 14.5,
        lineHeight: 21,
        textAlign: 'center',
    },

    descriptionCompact: {
        fontSize: 13.5,
        lineHeight: 19,
    },

    descriptionVeryCompact: {
        fontSize: 12.5,
        lineHeight: 17,
    },

    featureSection: {
        gap: 10,
    },

    featureSectionCompact: {
        gap: 7,
    },

    featureCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 13,
        backgroundColor: palette.card,
        borderWidth: 1,
        borderColor: palette.sheetSeparator,
        borderRadius: 16,
    },

    featureCardCompact: {
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 14,
    },

    featureCardVeryCompact: {
        paddingVertical: 8,
        borderRadius: 12,
    },

    featureIcon: {
        width: 42,
        height: 42,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: withAlpha(palette.primary, 0.11),
    },

    featureIconCompact: {
        width: 36,
        height: 36,
        borderRadius: 10,
    },

    featureContent: {
        flex: 1,
        gap: 3,
    },

    featureTitle: {
        color: palette.text,
        fontSize: 14,
        fontWeight: '700',
    },

    featureTitleCompact: {
        fontSize: 13.5,
    },

    featureDescription: {
        color: palette.textSecondary,
        fontSize: 12,
        lineHeight: 16,
    },

    featureDescriptionCompact: {
        fontSize: 11.5,
        lineHeight: 15,
    },

    loginSection: {
        gap: 13,
    },

    loginSectionCompact: {
        gap: 9,
    },

    loginSectionVeryCompact: {
        gap: 7,
    },

    loginHeading: {
        gap: 4,
        alignItems: 'center',
    },

    loginTitle: {
        color: palette.text,
        fontSize: 20,
        fontWeight: '800',
        letterSpacing: -0.5,
    },

    loginTitleCompact: {
        fontSize: 18,
    },

    loginDescription: {
        color: palette.textSecondary,
        fontSize: 13,
        textAlign: 'center',
    },

    loginDescriptionCompact: {
        fontSize: 12,
    },

    error: {
        color: palette.error,
        fontSize: 12.5,
        textAlign: 'center',
        lineHeight: 17,
    },

    securityRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },

    securityText: {
        color: palette.textSecondary,
        fontSize: 11,
        fontWeight: '500',
    },

    footer: {
        gap: 10,
        alignItems: 'center',
    },

    footerCompact: {
        gap: 7,
    },

    footerVeryCompact: {
        gap: 5,
    },

    footerDivider: {
        width: '100%',
        height: StyleSheet.hairlineWidth,
        backgroundColor: palette.sheetSeparator,
    },

    legalRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        flexWrap: 'wrap',
        gap: 5,
        paddingHorizontal: 4,
    },

    legalText: {
        color: palette.textSecondary,
        fontSize: 11,
        lineHeight: 16,
        textAlign: 'center',
        flexShrink: 1,
    },

    legalTextCompact: {
        fontSize: 10.5,
        lineHeight: 14,
    },

    legalLink: {
        color: palette.text,
        fontWeight: '600',
    },

    footerBrand: {
        color: palette.textSecondary,
        fontSize: 9,
        fontWeight: '700',
        letterSpacing: 2,
    },
});
