import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../l10n/app_strings.dart';
import '../providers/glove_data_provider.dart';
import '../theme/app_theme.dart';
import '../widgets/patient_recording_widgets.dart';
import 'connection_screen.dart';
import 'live_hand_screen.dart';
import 'patient_assignment_screen.dart';
import 'progress_screen.dart';
import 'session_screen.dart';
import 'settings_screen.dart';
import 'today_screen.dart';

class AppShell extends StatefulWidget {
  const AppShell({super.key});

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  int _currentIndex = 0;

  void _selectDestination(int index) => setState(() => _currentIndex = index);

  @override
  Widget build(BuildContext context) {
    final (connected, needsPatient) = context.select(
      (GloveDataProvider p) => (p.isConnected, p.needsPatient),
    );
    if (needsPatient) return const PatientAssignmentScreen();
    if (!kIsWeb && !connected) {
      return const ConnectionScreen();
    }
    final wide = kIsWeb && MediaQuery.sizeOf(context).width >= 980;
    final strings = context.strings;
    final destinations = [
      NavigationDestination(
        icon: const Icon(Icons.home_outlined),
        selectedIcon: const Icon(Icons.home_rounded),
        label: strings.today,
      ),
      NavigationDestination(
        icon: const Icon(Icons.front_hand_outlined),
        selectedIcon: const Icon(Icons.front_hand_rounded),
        label: strings.live,
      ),
      NavigationDestination(
        icon: const Icon(Icons.play_circle_outline_rounded),
        selectedIcon: const Icon(Icons.play_circle_fill_rounded),
        label: strings.session,
      ),
      NavigationDestination(
        icon: const Icon(Icons.insights_outlined),
        selectedIcon: const Icon(Icons.insights_rounded),
        label: strings.progress,
      ),
    ];
    final screens = [
      TodayScreen(
        onStartSession: () => _selectDestination(2),
        onViewLive: () => _selectDestination(1),
        onViewProgress: () => _selectDestination(3),
        showSettings: !wide,
      ),
      const LiveHandScreen(),
      const SessionScreen(),
      const ProgressScreen(),
    ];
    final pages = Padding(
      padding: EdgeInsets.only(top: wide ? 24 : 0),
      child: IndexedStack(
        index: _currentIndex,
        children: [
          for (var index = 0; index < screens.length; index++)
            TickerMode(
              enabled: index == _currentIndex,
              child: AnimatedOpacity(
                opacity: index == _currentIndex ? 1 : 0,
                duration: AppMotion.duration(context, AppMotion.fast),
                child: screens[index],
              ),
            ),
        ],
      ),
    );
    return Scaffold(
      body: Row(
        children: [
          if (wide) ...[
            _DesktopNavigation(
              destinations: destinations,
              selectedIndex: _currentIndex,
              onSelect: _selectDestination,
            ),
            VerticalDivider(
              width: 1,
              color: Theme.of(context).colorScheme.outlineVariant,
            ),
          ],
          Expanded(
            key: const ValueKey('app-pages'),
            child: SafeArea(
              bottom: false,
              child: Column(
                children: [
                  const PatientRecordingStatus(),
                  Expanded(child: pages),
                ],
              ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: wide
          ? null
          : SafeArea(
              top: false,
              child: NavigationBar(
                selectedIndex: _currentIndex,
                onDestinationSelected: _selectDestination,
                destinations: destinations,
              ),
            ),
    );
  }
}

class _DesktopNavigation extends StatelessWidget {
  const _DesktopNavigation({
    required this.destinations,
    required this.selectedIndex,
    required this.onSelect,
  });

  final List<NavigationDestination> destinations;
  final int selectedIndex;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    return NavigationRail(
      extended: true,
      minExtendedWidth: 224,
      backgroundColor: colors.surfaceContainerLowest,
      indicatorColor: colors.primaryContainer,
      selectedLabelTextStyle: theme.textTheme.labelLarge,
      unselectedLabelTextStyle: theme.textTheme.labelLarge?.copyWith(
        color: colors.onSurfaceVariant,
        fontWeight: FontWeight.w500,
      ),
      scrollable: true,
      leading: SizedBox(
        width: 224,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 18, 16, 22),
          child: Row(
            children: [
              DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.primary,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(9),
                  child: Icon(
                    Icons.front_hand_rounded,
                    size: 21,
                    color: colors.onPrimary,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  context.strings.appTitle,
                  style: theme.textTheme.titleMedium,
                ),
              ),
            ],
          ),
        ),
      ),
      selectedIndex: selectedIndex,
      onDestinationSelected: onSelect,
      destinations: [
        for (final destination in destinations)
          NavigationRailDestination(
            icon: destination.icon,
            selectedIcon: destination.selectedIcon,
            label: Text(destination.label),
          ),
      ],
      trailingAtBottom: true,
      trailing: Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: TextButton.icon(
          onPressed: () => Navigator.of(context)
              .push(MaterialPageRoute(builder: (_) => const SettingsScreen())),
          icon: const Icon(Icons.tune_rounded),
          label: Text(context.strings.settings),
        ),
      ),
    );
  }
}
